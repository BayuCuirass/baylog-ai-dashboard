import { NextResponse } from 'next/server';
import { GoogleGenerativeAI } from '@google/generative-ai';

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY!);

export async function POST(req: Request) {
  try {
    const formData = await req.formData();
    const file = formData.get('file') as File;

    if (!file) return NextResponse.json({ error: 'File video tidak ditemukan' }, { status: 400 });

    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    const base64Data = buffer.toString('base64');

    const model = genAI.getGenerativeModel({ model: 'gemini-2.5-flash' });

    const prompt = `
Kamu adalah Visual Director & Edu-Video Specialist.
Tonton dan dengarkan klip video/audio pembelajaran ini secara seksama.
Tugasmu: Berikan 4 rekomendasi kata kunci (keyword) visual Pexels dalam Bahasa Inggris yang SANGAT RELEVAN, SINEMATIK, dan EDUKATIF untuk menggambarkan konsep, metafora visual, atau aksi ilmiah/teknologi yang sedang dibicarakan dalam video.

Contoh keyword bagus:
- "abstract brain neural connections glowing"
- "macro laboratory microscope reaction"
- "vintage astronomy telescope stargazing"
- "data visualization digital graph hud"

STRUKTUR JSON WAJIB (JANGAN ADA TEKS LAIN):
{
  "keywords": [
    "keyword english 1",
    "keyword english 2",
    "keyword english 3",
    "keyword english 4"
  ]
}
`;

    const result = await model.generateContent([
      prompt,
      { inlineData: { data: base64Data, mimeType: file.type } }
    ]);

    const rawText = result.response.text();
    const jsonMatch = rawText.match(/\{[\s\S]*\}/);
    if (!jsonMatch) throw new Error("Gemini gagal mengembalikan JSON.");
    
    return NextResponse.json(JSON.parse(jsonMatch[0]));

  } catch (error) {
    console.error("Analyze Clip Error:", error);
    return NextResponse.json({ error: 'Gagal menganalisa klip materi' }, { status: 500 });
  }
}