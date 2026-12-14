import { NextResponse } from 'next/server';
import { GoogleGenerativeAI } from '@google/generative-ai';

// Video panjang (webinar, kuliah, podcast berjam-jam) butuh waktu proses di Gemini
export const maxDuration = 600;

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY!);

function normalizeYoutubeUrl(url: string): string {
  const match = url.match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?v=|live\/|shorts\/))([a-zA-Z0-9_-]{11})/);
  if (!match) return url;
  return `https://www.youtube.com/watch?v=${match[1]}`;
}

const FPS_SCHEDULE = [0.5, 0.5, 0.2, 0.1];

async function generateWithRetry(
  model: ReturnType<typeof genAI.getGenerativeModel>,
  buildParts: (fps: number) => Parameters<ReturnType<typeof genAI.getGenerativeModel>['generateContent']>[0],
  maxAttempts = FPS_SCHEDULE.length
) {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const fps = FPS_SCHEDULE[Math.min(attempt - 1, FPS_SCHEDULE.length - 1)];
    try {
      return await model.generateContent(buildParts(fps));
    } catch (err: unknown) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isBadArgument = msg.includes('400') || msg.includes('INVALID_ARGUMENT');
      const isNetworkHiccup = msg.includes('fetch failed') || msg.includes('ECONNRESET') || msg.includes('timeout') || msg.includes('ETIMEDOUT');
      if ((!isBadArgument && !isNetworkHiccup) || attempt === maxAttempts) throw err;
      console.warn(`Gemini coba ulang (${attempt}/${maxAttempts}): ${msg.slice(0, 120)}`);
      await new Promise((r) => setTimeout(r, 800 * attempt));
    }
  }
  throw lastError;
}

const PROMPT_TEMPLATE = (campaignBrief: string) => `
Kamu adalah Master Editor Edukasi & Lead Content Clipper untuk video pembelajaran, podcast wawasan, kuliah umum, dan materi edukatif (TikTok Edu / Shorts / Reels Edu).

Tugasmu: Tonton dan dengarkan video ini secara menyeluruh. Temukan potongan momen "Golden Insight", analogi terbaik, penjelasan konsep paling berharga, atau bantahan mitos (Myth-Buster) yang paling layak dijadikan klip edukasi viral berbobot.

Brief / Fokus Khusus dari User: "${campaignBrief || 'Cari momen dengan insight paling membuka wawasan, penjelasan paling tajam, atau konsep yang paling aplikatif.'}"

ATURAN KETAT:
1. Cari maksimal 6 momen edukatif terbaik dari video. Timestamp WAJIB presisi berdasarkan apa yang beneran diucapkan/ditampilkan di video (format mm:ss - mm:ss atau hh:mm:ss - hh:mm:ss).
2. "hook_caption": Teks pembuka 2 detik pertama video yang membuat audiens penasaran ingin belajar ("Ternyata begini cara...", "Penyebab utama kenapa kita...", "Satu prinsip penting tentang...").
3. "title": Judul klip yang deskriptif dan bernilai edukasi tinggi.
4. "why": Mengapa potongan ini penting diketahui audiens dan konsep apa yang dijelaskan.
5. "overlay_text": Teks poin utama (key bullet/headline) yang nempel di layar video agar poin pembelajaran langsung terbaca tanpa audio sekalipun.
6. "capcut_edits": 3 instruksi spesifik untuk editor CapCut (misal: "Zoom in pada saat pembicara menyebut rumus", "Tambahkan animasi teks warna kuning untuk kata kunci X", "Sound effect pop saat poin 2 muncul").
7. "caption": Caption siap-posting yang informatif, rapi, ramah, dan mengajak audiens berdiskusi.
8. "viral_score": 65-99, nilai potensi engagement edukatif secara objektif.
9. "category": Salah satu dari kategori berikut:
   - "insight" (Golden Insight / Konsep Kunci)
   - "breakthrough" (Momen Penemuan / Terobosan)
   - "myth-buster" (Bongkar Mitos & Fakta Nyata)
   - "practical-tip" (Tips Praktis / Langkah Aksi)
   - "analogy" (Analogi Cerdas / Penjelasan Sederhana)
   - "highlight" (Ringkasan Poin Utama)
10. "hashtags": 3-5 tag edukasi yang spesifik sesuai topik yang dibahas.
11. "meme_caption": Ringkasan naskah caption umum untuk platform edukasi mikro.
12. "sound_effect_suggestion": Saran background music / sound effect yang cocok untuk video edukasi (misal: "Lo-Fi study beat", "Cinematic ambient mystery", "Gentle acoustic motivation").

STRUKTUR JSON WAJIB (JANGAN ADA TEKS LAIN DI LUAR JSON, JANGAN PAKAI MARKDOWN):
{
  "hook_caption": "Teks hook edukatif 2 detik pertama...",
  "highlight_moments": [
    {
      "timestamp": "01:20 - 02:10",
      "title": "Prinsip Utama Mengatasi Prokrastinasi",
      "viral_score": 92,
      "category": "insight",
      "why": "Penjelasan mekanisme otak dan dopamin saat menunda pekerjaan...",
      "overlay_text": "DOPAMINE DETOX & ATURAN 2 MENIT",
      "capcut_edits": [
        "Tambahkan bold headline di atas layar 'KUNCI FOKUS'",
        "Gunakan efek highlight teks pada kata 'Aturan 2 Menit'",
        "Transisi slide smooth di detik ke-15"
      ],
      "caption": "Pernah nggak ngerasa susah banget mulai kerja? Ternyata ini penjelasan ilmiahnya...",
      "hashtags": ["#edukasi", "#produktivitas", "#psikologi", "#tipsbelajar"]
    }
  ],
  "meme_caption": "Simpan insight penting ini buat referensi belajar kamu nanti!",
  "sound_effect_suggestion": "Background music lofi tenang dan efek pop text",
  "hashtags": ["#belajartiaphari", "#edukasitiktok", "#wawasan", "#educlip", "#faktamenarik"]
}`;

export async function POST(req: Request) {
  try {
    const contentType = req.headers.get('content-type') || '';
    const model = genAI.getGenerativeModel(
      {
        model: 'gemini-2.5-flash',
        generationConfig: { mediaResolution: 'MEDIA_RESOLUTION_LOW' } as any,
      },
      { timeout: 540000 }
    );

    let result;

    if (contentType.includes('application/json')) {
      // Mode Link YouTube
      const body = await req.json();
      const rawUrl = (body.youtubeUrl as string) || '';
      const campaignBrief = (body.campaignBrief as string) || '';

      if (!rawUrl.trim()) {
        return NextResponse.json({ error: 'Link YouTube tidak ditemukan' }, { status: 400 });
      }

      const youtubeUrl = normalizeYoutubeUrl(rawUrl.trim());

      result = await generateWithRetry(model, (fps) => [
        PROMPT_TEMPLATE(campaignBrief),
        {
          fileData: { fileUri: youtubeUrl, mimeType: 'video/mp4' },
          videoMetadata: { fps },
        } as any,
      ]);
    } else {
      // Mode Upload File Video
      const formData = await req.formData();
      const file = formData.get('file') as File;
      const campaignBrief = (formData.get('campaignBrief') as string) || '';

      if (!file) return NextResponse.json({ error: 'File video tidak ditemukan' }, { status: 400 });

      const arrayBuffer = await file.arrayBuffer();
      const buffer = Buffer.from(arrayBuffer);
      const base64Data = buffer.toString('base64');

      result = await generateWithRetry(model, (fps) => [
        PROMPT_TEMPLATE(campaignBrief),
        {
          inlineData: { data: base64Data, mimeType: file.type },
          videoMetadata: { fps },
        } as any,
      ]);
    }

    const rawText = result.response.text();
    const jsonMatch = rawText.match(/\{[\s\S]*\}/);
    if (!jsonMatch) throw new Error("Gemini gagal mengembalikan JSON.");

    return NextResponse.json(JSON.parse(jsonMatch[0]));

  } catch (error) {
    console.error("EduClip Analyzer Error:", error);
    const msg = error instanceof Error ? error.message : String(error);
    const isFrameLimit = msg.includes('10800') || msg.includes('fewer than');
    const isBadArgument = msg.includes('400') || msg.includes('INVALID_ARGUMENT');
    const friendly = isFrameLimit
      ? `Video terlalu panjang untuk dianalisis penuh. Coba potong sebagian durasi materi/webinar terlebih dahulu.`
      : isBadArgument
      ? `Gagal memproses video. Pastikan link YouTube publik dan video bukan siaran live yang belum diarsipkan.`
      : 'Gagal menganalisis klip edukasi: ' + msg;
    return NextResponse.json({ error: friendly }, { status: 500 });
  }
}