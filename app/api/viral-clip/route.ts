// app/api/viral-clip/route.ts
import { NextResponse } from "next/server";
import { GoogleGenerativeAI } from "@google/generative-ai";

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY!);

export async function POST(req: Request) {
  try {
    const formData = await req.formData();
    const file = formData.get("file") as File;
    const context = (formData.get("context") as string) || "";

    if (!file) {
      return NextResponse.json({ error: "File video tidak ditemukan" }, { status: 400 });
    }

    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    const base64Data = buffer.toString("base64");

    const model = genAI.getGenerativeModel({ model: "gemini-2.5-flash" });

    const prompt = `
Kamu editor clipper video Indonesia yang jago nyari momen buat diclip pendek (TikTok/Reels/Shorts).

GAYA BAHASA WAJIB: santai, natural, ngobrol biasa. DILARANG alay — jangan lebay, jangan CAPSLOCK berlebihan, jangan tumpuk-tumpuk emoji, jangan kata generik norak kayak "gaes", "gasskeun", "cusss", "auto fyp". Anggap kamu nulis caption buat clipper yang udah punya audience sendiri, bukan akun clickbait baru.

Tonton dan dengarkan video ini SAMPAI HABIS. Cari momen ASLI yang benar-benar ada di video ini (bukan karangan generik) yang paling berpotensi diclip: reaksi menarik, statement kuat, momen lucu, plot twist, atau insight yang bikin orang mau nonton ulang / komen.

Konteks tambahan dari user (kalau ada, WAJIB dipertimbangkan): "${context || "tidak ada, cari yang paling worth aja"}"

ATURAN KETAT:
1. Timestamp WAJIB berdasarkan momen yang beneran kamu lihat/dengar di video (format mm:ss - mm:ss), jangan tebakan generik.
2. Maksimal 6 momen terbaik.
3. "title" singkat, deskriptif, bukan judul clickbait.
4. "why" jelasin spesifik apa yang kejadi di momen itu (siapa ngomong/lakuin apa) dan kenapa itu menarik.
5. "capcutEdits" isi 3 instruksi edit CapCut yang SPESIFIK (nama fitur/efek/text style/pacing/transisi), bukan saran umum kayak "tambahin teks".
6. "caption" adalah caption siap-posting buat clip itu, ngobrol natural, TIDAK alay, boleh pakai maksimal 1 emoji kalau memang pas.
7. "viralScore" 60-99, jujur sesuai kekuatan momen — jangan semua dikasih nilai tinggi.
8. "category" salah satu dari: reaction, highlight, funny, emotional, educational, plot-twist
9. "hashtags" 3-5 tag relevan sama isi momen, bukan tag generik doang.

STRUKTUR JSON WAJIB (JANGAN ADA TEKS LAIN DI LUAR JSON, JANGAN PAKAI MARKDOWN):
{
  "overallStrategy": "strategi singkat 2-3 kalimat, natural, bukan template",
  "moments": [
    {
      "timestamp": "00:00 - 00:00",
      "title": "...",
      "viralScore": 85,
      "category": "reaction",
      "why": "...",
      "capcutEdits": ["...", "...", "..."],
      "caption": "...",
      "hashtags": ["#tag1", "#tag2", "#tag3"]
    }
  ]
}`;

    const result = await model.generateContent([
      prompt,
      { inlineData: { data: base64Data, mimeType: file.type } },
    ]);

    const rawText = result.response.text();
    const jsonMatch = rawText.match(/\{[\s\S]*\}/);
    if (!jsonMatch) throw new Error("Gemini gagal mengembalikan JSON.");

    return NextResponse.json(JSON.parse(jsonMatch[0]));
  } catch (error) {
    console.error("Viral Clip Error:", error);
    const msg = error instanceof Error ? error.message : String(error);
    return NextResponse.json({ error: "Gagal menganalisa video: " + msg }, { status: 500 });
  }
}