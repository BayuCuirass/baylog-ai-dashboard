import { NextResponse } from 'next/server';
import { GoogleGenerativeAI } from '@google/generative-ai';

export const maxDuration = 120;

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY!);

const PROMPT = `
Transkrip audio dari video pendek ini KATA PER KATA, dalam bahasa aslinya (kemungkinan besar Bahasa Indonesia campur Inggris/gaul, tulis apa adanya sesuai yang diucapkan, jangan diterjemahkan atau dirapikan).

ATURAN KETAT:
1. Timestamp "start" dan "end" tiap kata dalam DETIK (boleh desimal, misal 1.24), relatif ke detik ke-0 video ini.
2. Timestamp harus berurutan, tidak boleh tumpang tindih, dan sesuai durasi video.
3. Tulis kata sesuai pengucapan natural (boleh disingkat kalau memang diucapkan singkat), jangan tambah kata yang gak ada.
4. Kalau ada bagian yang gak jelas/hening/musik doang, skip aja, jangan dipaksain jadi kata.
5. Jangan gabung banyak kata jadi satu entri "word" — satu entri = satu kata.

STRUKTUR JSON WAJIB (JANGAN ADA TEKS LAIN DI LUAR JSON, JANGAN PAKAI MARKDOWN):
{
  "words": [
    { "word": "...", "start": 0.0, "end": 0.35 }
  ]
}`;

export async function POST(req: Request) {
  try {
    const formData = await req.formData();
    const file = formData.get('file') as File;
    if (!file) return NextResponse.json({ error: 'File clip tidak ditemukan' }, { status: 400 });

    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    const base64Data = buffer.toString('base64');

    const model = genAI.getGenerativeModel(
      { model: 'gemini-2.5-flash' },
      { timeout: 120000 }
    );

    const result = await model.generateContent([
      PROMPT,
      { inlineData: { data: base64Data, mimeType: file.type || 'video/mp4' } },
    ]);

    const rawText = result.response.text();
    const jsonMatch = rawText.match(/\{[\s\S]*\}/);
    if (!jsonMatch) throw new Error('Gemini gagal mengembalikan JSON transkrip.');

    const parsed = JSON.parse(jsonMatch[0]);
    if (!Array.isArray(parsed.words)) throw new Error('Format transkrip tidak sesuai.');

    return NextResponse.json(parsed);
  } catch (error) {
    console.error('Transcribe Clip Error:', error);
    const msg = error instanceof Error ? error.message : String(error);
    return NextResponse.json({ error: 'Gagal transkrip clip: ' + msg }, { status: 500 });
  }
}