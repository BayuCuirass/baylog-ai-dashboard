import { NextResponse } from 'next/server';
import { GoogleGenerativeAI } from '@google/generative-ai';

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY!);

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const {
      topic = 'auto',
      prompt = '',
      format = 'shorts',
      visualStyle = 'konon_cartoon',
      excludeTopics = []
    } = body;

    const isLong = format === 'long';
    const sceneCount = isLong ? 10 : 8;
    const lockedSeed = Math.floor(100000 + Math.random() * 899999);

    const styleMap: Record<string, string> = {
      konon_cartoon: '2D stylized cartoon character with thick black outline and warm cel-shading inside a 3D stylized environment, dramatic atmospheric lighting, Indonesian educational animation frame, no text, no watermark',
      pixar_3d: '3D Pixar Disney animated film style, expressive stylized characters and scientific visuals, vibrant volumetric lighting, ultra detailed CGI render, no text, no watermark',
      office_hybrid: '2D minimalist round-head cartoon character with thick black outline inside a warm 3D illustrated studio with dramatic lamp lighting, no text, no watermark',
      ghibli_anime: 'Studio Ghibli hand-painted anime film style, lush nature and cosmic scenery, warm nostalgic lighting, no text, no watermark'
    };

    const artStyle = styleMap[visualStyle] || styleMap.konon_cartoon;
    const topicInstruction =
      !topic || topic === 'auto'
        ? `PILIH 1 TOPIK EDUKASI SAINS / SEJARAH / FENOMENA ALAM VIRAL YANG BIKIN PENASARAN (contoh: kenapa bumi bulat, apa jadinya jika bulan menghilang, misteri palung mariana, kenapa langit biru). JANGAN gunakan topik berikut: ${JSON.stringify(excludeTopics)}.`
        : `TOPIK: "${topic}"`;

    const systemPrompt = `
Anda adalah Sutradara & Penulis Naskah Kanal YouTube Shorts & FB Reels Edukasi Animasi AI Viral Indonesia.
${topicInstruction}
${prompt ? `CATATAN: "${prompt}"` : ''}
JUMLAH ADEGAN: ${sceneCount} adegan (${isLong ? '3-4 menit' : '45-55 detik'}).

ATURAN NARASI (UNTUK VOICEOVER NATURAL):
1. Gaya tutur santai, memikat, dan langsung memancing rasa penasaran di detik 0 ("Pernah kepikiran gak sih...", "Bayangin deh...", "Anehnya...").
2. Panjang per adegan: 12-16 kata, gunakan tanda koma dan titik untuk jeda napas natural.

ATURAN VISUAL 100% GAMBAR AI KONSISTEN:
1. Tentukan 1 "character_visual_anchor" bahasa Inggris yang spesifik (contoh: "2D stylized cartoon Indonesian young narrator with thick black outline, neat black hair, wearing yellow jacket").
2. Di setiap adegan, tulis "ai_image_prompt" dalam bahasa Inggris yang menggabungkan gaya visual, karakter (jika muncul), serta ilustrasi edukasi/metafora visual yang PERSIS menjelaskan kalimat narasi adegan tersebut.

FORMAT OUTPUT WAJIB JSON MURNI:
{
  "selected_topic": "Judul topik singkat untuk log anti-duplikat",
  "youtube_title": "Judul Viral Menarik + Emoji",
  "youtube_description": "Ringkasan edukatif singkat + pertanyaan pancingan komentar",
  "youtube_tags": "edukasi, sains, faktamenarik, animasiai, shorts, tahukahkamu",
  "facebook_caption": "Caption pendek memancing diskusi di komentar...",
  "character_profile": {
    "visual_anchor": "detailed English description of the consistent cartoon narrator",
    "seed": ${lockedSeed}
  },
  "scenes": [
    {
      "scene_number": 1,
      "section_label": "Hook",
      "text": "Kalimat narasi adegan 1...",
      "camera_motion": "zoom_in",
      "ai_image_prompt": "detailed English scene description",
      "seed": ${lockedSeed}
    }
  ]
}
`;

    const candidateModels = ['gemini-2.5-flash', 'gemini-2.5-flash-lite'];
    let lastError: unknown = null;
    let parsed: Record<string, any> | null = null;

    for (const modelName of candidateModels) {
      try {
        const model = genAI.getGenerativeModel({
          model: modelName,
          generationConfig: {
            responseMimeType: 'application/json',
            temperature: 0.85
          }
        });

        const result = await model.generateContent(systemPrompt);
        const rawText = result.response.text().trim();
        const jsonMatch = rawText.match(/\{[\s\S]*\}/);
        parsed = JSON.parse(jsonMatch ? jsonMatch[0] : rawText);

        if (parsed?.scenes && Array.isArray(parsed.scenes)) {
          const anchor = parsed.character_profile?.visual_anchor || '';
          parsed.scenes = parsed.scenes.map((s: any) => {
            const cleanedPrompt = String(s.ai_image_prompt || '')
              .replace(/\[character_visual_anchor\]/gi, anchor);
            return {
              ...s,
              ai_image_prompt: `${artStyle}, ${anchor ? `featuring ${anchor}, ` : ''}${cleanedPrompt}`
            };
          });
          parsed.full_script = parsed.scenes.map((s: any) => s.text).join(' ');
          break;
        }
      } catch (err) {
        lastError = err;
      }
    }

    if (!parsed) throw lastError || new Error('Gagal menyusun naskah.');
    return NextResponse.json(parsed);
  } catch (error: any) {
    return NextResponse.json({ error: error.message || 'Gagal generate naskah.' }, { status: 500 });
  }
}