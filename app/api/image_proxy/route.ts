import { NextResponse } from 'next/server';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

const CACHE_DIR = path.join(process.cwd(), '.cache', 'images');

function ensureCacheDir() {
  if (!fs.existsSync(CACHE_DIR)) {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
  }
}

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const aiPrompt = searchParams.get('ai_prompt') || searchParams.get('prompt') || '';
  const orientation = searchParams.get('orientation') || 'portrait';
  const seed = searchParams.get('seed') || '42';

  const geminiKey = process.env.GEMINI_API_KEY || '';
  const hfToken = searchParams.get('hf_token') || process.env.HF_TOKEN || '';
  const pollinationsKey = searchParams.get('pollinations_key') || process.env.POLLINATIONS_API_KEY || '';

  if (!aiPrompt) {
    return NextResponse.json({ error: 'Prompt diperlukan' }, { status: 400 });
  }

  const width = orientation === 'portrait' ? 768 : 1344;
  const height = orientation === 'portrait' ? 1344 : 768;
  const cleanAiPrompt = aiPrompt.replace(/[^\w\s,.-]/gi, ' ').trim().replace(/\s+/g, ' ');
  const cacheKey = crypto.createHash('md5').update(`${cleanAiPrompt}|${seed}|${width}x${height}`).digest('hex');
  const cacheFile = path.join(CACHE_DIR, `${cacheKey}.jpg`);

  try {
    ensureCacheDir();
    if (fs.existsSync(cacheFile)) {
      return new NextResponse(fs.readFileSync(cacheFile), {
        headers: {
          'Content-Type': 'image/jpeg',
          'Cache-Control': 'public, max-age=86400',
          'X-Visual-Source': 'disk_cache_ai'
        }
      });
    }
  } catch (_) {}

  if (geminiKey) {
    try {
      const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash-exp-image-generation:generateContent?key=${geminiKey}`;
      const gRes = await fetch(geminiUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: `Generate a vertical 9:16 illustration: ${cleanAiPrompt}` }] }],
          generationConfig: { responseModalities: ['IMAGE'] }
        }),
        signal: AbortSignal.timeout(25000)
      });

      if (gRes.ok) {
        const gData = await gRes.json();
        const imgPart = gData?.candidates?.[0]?.content?.parts?.find((p: any) => p.inlineData?.data);
        if (imgPart?.inlineData?.data) {
          const buf = Buffer.from(imgPart.inlineData.data, 'base64');
          try { fs.writeFileSync(cacheFile, buf); } catch (_) {}
          return new NextResponse(buf, {
            headers: {
              'Content-Type': imgPart.inlineData.mimeType || 'image/png',
              'Cache-Control': 'public, max-age=86400',
              'X-Visual-Source': 'gemini_native_image'
            }
          });
        }
      }
    } catch (_) {}
  }

  if (pollinationsKey) {
    try {
      const genUrl = `https://gen.pollinations.ai/image/${encodeURIComponent(cleanAiPrompt)}?width=${width}&height=${height}&seed=${seed}&model=flux&nologo=true`;
      const res = await fetch(genUrl, {
        headers: { Authorization: `Bearer ${pollinationsKey}` },
        signal: AbortSignal.timeout(25000)
      });
      if (res.ok) {
        const buf = Buffer.from(await res.arrayBuffer());
        try { fs.writeFileSync(cacheFile, buf); } catch (_) {}
        return new NextResponse(buf, {
          headers: {
            'Content-Type': res.headers.get('content-type') || 'image/jpeg',
            'Cache-Control': 'public, max-age=86400',
            'X-Visual-Source': 'pollinations_flux_pro'
          }
        });
      }
    } catch (_) {}
  }

  if (hfToken) {
    try {
      const hfRes = await fetch('https://router.huggingface.co/hf-inference/models/black-forest-labs/FLUX.1-schnell', {
        method: 'POST',
        headers: { Authorization: `Bearer ${hfToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ inputs: cleanAiPrompt, parameters: { width, height, num_inference_steps: 4 } }),
        signal: AbortSignal.timeout(28000)
      });
      if (hfRes.ok) {
        const buf = Buffer.from(await hfRes.arrayBuffer());
        try { fs.writeFileSync(cacheFile, buf); } catch (_) {}
        return new NextResponse(buf, {
          headers: {
            'Content-Type': hfRes.headers.get('content-type') || 'image/jpeg',
            'Cache-Control': 'public, max-age=86400',
            'X-Visual-Source': 'huggingface_flux'
          }
        });
      }
    } catch (_) {}
  }

  try {
    const pollUrl = `https://image.pollinations.ai/prompt/${encodeURIComponent(cleanAiPrompt)}?width=${width}&height=${height}&seed=${seed}&nologo=true`;
    const imgRes = await fetch(pollUrl, { signal: AbortSignal.timeout(28000) });
    if (imgRes.ok && (imgRes.headers.get('content-type') || '').startsWith('image/')) {
      const buf = Buffer.from(await imgRes.arrayBuffer());
      try { fs.writeFileSync(cacheFile, buf); } catch (_) {}
      return new NextResponse(buf, {
        headers: {
          'Content-Type': imgRes.headers.get('content-type') || 'image/jpeg',
          'Cache-Control': 'public, max-age=86400',
          'X-Visual-Source': 'pollinations_free'
        }
      });
    }
  } catch (_) {}

  return NextResponse.json(
    { error: 'Semua provider gambar AI sedang sibuk. Coba ulangi beberapa detik lagi.' },
    { status: 503 }
  );
}
