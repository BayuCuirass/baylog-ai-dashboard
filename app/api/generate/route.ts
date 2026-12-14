import { NextResponse } from 'next/server';
import { GoogleGenerativeAI } from '@google/generative-ai';

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY!);

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const {
      topic,
      prompt,
      format = 'shorts',
      visualStyle = 'konon_cartoon'
    } = body;

    const isLong = format === 'long';
    const sceneCount = isLong ? 10 : 8;
    const lockedSeed = Math.floor(100000 + Math.random() * 899999);

    const styleMap: Record<string, string> = {
      konon_cartoon: '2D stylized cartoon character with thick black outline and warm cel-shading standing inside a 3D stylized low-poly environment, dramatic atmospheric lighting, Indonesian setting, clean modern animation frame, no text, no watermark',
      pixar_3d: '3D Pixar Disney animated film style, expressive stylized Indonesian characters, vibrant volumetric lighting, ultra detailed CGI render, no text, no watermark',
      office_hybrid: '2D minimalist round-head cartoon character with thick black outline inside a warm 3D illustrated room with dramatic lamp lighting, no text, no watermark',
      ghibli_anime: 'Studio Ghibli hand-painted anime film style, lush Indonesian nature and village, warm nostalgic lighting, painterly clouds, no text, no watermark'
    };

    const artStyle = styleMap[visualStyle] || styleMap.konon_cartoon;

    const systemPrompt = `
Anda adalah Sutradara & Penulis Naskah Kanal YouTube Shorts Animasi AI Viral Indonesia (gaya seperti "@kononkatanyaya" dan "@theofficeexplainer" — storytelling mengalir, bikin penasaran dari detik 0, visual kartun AI 100% konsisten, dan aman Monetisasi YouTube).

TOPIK: "${topic}"
${prompt ? `CATATAN: "${prompt}"` : ''}
JUMLAH ADEGAN: ${sceneCount} adegan (${isLong ? '3-4 menit' : '50-60 detik'}).

ATURAN GAYA BAHASA STORYTELLING (PENTING AGAR VOICEOVER TERDENGAR HIDUP & TIDAK KAKU):
1. Tulis dengan gaya tutur lisan orang Indonesia bercerita santai tapi memikat (contoh: "Bayangin deh...", "Pernah denger gak...", "Anehnya, pas dia nengok ke belakang...", "Ternyata, alasannya jauh lebih gila dari yang kita kira!").
2. Gunakan kalimat pendek-pendek yang natural, tanda koma dan titik yang pas untuk jeda napas manusia.
3. Panjang per adegan: 12-16 kata untuk Shorts.

ATURAN VISUAL 100% GAMBAR AI KONSISTEN (WAJIB NYAMBUNG ANTAR ADEGAN & NARASI):
1. Tentukan 1 "character_visual_anchor" berbahasa Inggris yang sangat spesifik (contoh: "2D stylized cartoon Indonesian young man with thick black outline, warm tan skin, neat short black hair, wearing beige collared shirt, holding a small yellow notebook").
2. Di SETIAP adegan, "ai_image_prompt" WAJIB menggabungkan:
   - Gaya: "${artStyle}"
   - Karakter (jika tokoh muncul di adegan): [character_visual_anchor]
   - Aksi, ekspresi wajah, dan latar tempat yang PERSIS menggambarkan kalimat narasi adegan tersebut!
3. Setiap adegan wajib punya "camera_motion" bergantian dari: "zoom_in", "zoom_out", "pan_left", "pan_right", "dramatic_tilt".
4. Setiap adegan wajib punya "visual_keyword" (2-4 kata bahasa Inggris relevan) sebagai cadangan.

FORMAT OUTPUT WAJIB JSON MURNI:
{
  "youtube_title": "Judul Viral Menarik (Contoh: Asal Usul Wonogiri yang Jarang Orang Tahu! 🏔️)",
  "youtube_description": "Ringkasan cerita edukatif yang menarik untuk deskripsi YouTube + ajakan diskusi di komentar.",
  "youtube_tags": "konon, edukasi, animasiai, asalusul, ceritarakyat, faktamenarik, shorts",
  "facebook_caption": "Caption singkat yang bikin penasaran...",
  "character_profile": {
    "visual_anchor": "detailed English description of the consistent cartoon character",
    "seed": ${lockedSeed}
  },
  "scenes": [
    {
      "scene_number": 1,
      "section_label": "Hook",
      "text": "Pernah kepikiran gak sih, kenapa jalan sawah yang sepi ini lampunya bisa nyala ngikutin langkahmu?",
      "camera_motion": "zoom_in",
      "ai_image_prompt": "${artStyle}, [character_visual_anchor] walking alone on a quiet Indonesian rice field path at night, warm glowing streetlamp behind him casting long shadow, curious expression",
      "seed": ${lockedSeed},
      "visual_keyword": "night rice field streetlamp"
    }
  ]
}
`;

    const candidateModels = ['gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-pro-latest'];
    let lastError: any = null;
    let parsed: any = null;

    for (const modelName of candidateModels) {
      try {
        const model = genAI.getGenerativeModel({
          model: modelName,
          generationConfig: {
            responseMimeType: 'application/json',
            temperature: 0.8
          }
        });

        const result = await model.generateContent(systemPrompt);
        const rawText = result.response.text().trim();

        let jsonString = rawText;
        if (jsonString.startsWith("```json")) {
          jsonString = jsonString.replace(/^```json\s*/, "").replace(/\s*```$/, "");
        } else if (jsonString.startsWith("```")) {
          jsonString = jsonString.replace(/^```\s*/, "").replace(/\s*```$/, "");
        }

        const jsonMatch = jsonString.match(/\{[\s\S]*\}/);
        parsed = JSON.parse(jsonMatch ? jsonMatch[0] : jsonString);

        if (parsed.scenes && Array.isArray(parsed.scenes)) {
          parsed.full_script = parsed.scenes.map((s: any) => s.text).join(" ");
          break;
        }
      } catch (err: any) {
        console.warn(`Model ${modelName} warning:`, err.message);
        lastError = err;
      }
    }

    if (!parsed) {
      throw lastError || new Error("Gagal menyusun naskah.");
    }

    return NextResponse.json(parsed);
  } catch (error: any) {
    console.error("AI Generate Error:", error);
    return NextResponse.json({
      error: error.message || 'Gagal generate naskah.'
    }, { status: 500 });
  }
}
