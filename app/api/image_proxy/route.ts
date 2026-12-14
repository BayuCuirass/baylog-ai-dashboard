import { NextResponse } from 'next/server';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const CACHE_DIR = path.join(process.cwd(), '.cache', 'images');

// Pastikan folder cache tersedia
function ensureCacheDir() {
  if (!fs.existsSync(CACHE_DIR)) {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
  }
}

// Pool video edukasi sejarah / alam Indonesia jika fallback video dibutuhkan
const FALLBACK_VIDEOS = {
  portrait: [
    'https://videos.pexels.com/video-files/4144968/4144968-hd_1080_1920_25fps.mp4',
    'https://videos.pexels.com/video-files/3571264/3571264-hd_1080_1920_30fps.mp4',
    'https://videos.pexels.com/video-files/5586616/5586616-hd_1080_1920_25fps.mp4',
  ],
  landscape: [
    'https://videos.pexels.com/video-files/3129671/3129671-hd_1920_1080_25fps.mp4',
    'https://videos.pexels.com/video-files/2887463/2887463-hd_1920_1080_25fps.mp4',
  ]
};

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const prompt = searchParams.get('prompt') || '';
  const aiPrompt = searchParams.get('ai_prompt') || prompt;
  const orientation = searchParams.get('orientation') || 'portrait';
  const sceneIdx = parseInt(searchParams.get('scene') || '0', 10);
  const seed = searchParams.get('seed') || '42';
  const mode = searchParams.get('mode') || 'ai_image';

  // Opsional: user bisa masukkan API key gratis langsung dari UI atau .env
  const hfToken = searchParams.get('hf_token') || process.env.HF_TOKEN || '';
  const pollinationsKey = searchParams.get('pollinations_key') || process.env.POLLINATIONS_API_KEY || '';

  if (!prompt && !aiPrompt) {
    return NextResponse.json({ error: 'Prompt diperlukan' }, { status: 400 });
  }

  const width = orientation === 'portrait' ? 576 : 1024;
  const height = orientation === 'portrait' ? 1024 : 576;

  // === MODE 1: GAMBAR ANIMASI AI (FLUX / 3D PIXAR / HISTORI) ===
  if (mode === 'ai_image' && aiPrompt) {
    const cleanAiPrompt = aiPrompt.replace(/[^\w\s,.-]/gi, ' ').trim().replace(/\s+/g, ' ');
    const cacheKey = crypto.createHash('md5').update(`${cleanAiPrompt}|${seed}|${width}x${height}`).digest('hex');
    const cacheFile = path.join(CACHE_DIR, `${cacheKey}.jpg`);

    // 0. Cek Disk Cache dulu (instan 0ms!)
    try {
      ensureCacheDir();
      if (fs.existsSync(cacheFile)) {
        const cachedBuf = fs.readFileSync(cacheFile);
        return new NextResponse(cachedBuf, {
          headers: {
            'Content-Type': 'image/jpeg',
            'Cache-Control': 'public, max-age=86400',
            'X-Visual-Source': 'disk_cache_ai'
          }
        });
      }
    } catch (_) {}

    // 1. Prioritas 1: Pollinations Gen API (jika ada API key)
    if (pollinationsKey) {
      try {
        const genUrl = `https://gen.pollinations.ai/image/${encodeURIComponent(cleanAiPrompt)}?width=${width}&height=${height}&seed=${seed}&model=flux&nologo=true`;
        const res = await fetch(genUrl, {
          headers: {
            'Authorization': `Bearer ${pollinationsKey}`,
            'User-Agent': USER_AGENT
          },
          signal: AbortSignal.timeout(20000)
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
      } catch (e: any) {
        console.warn('Pollinations Pro warning:', e.message);
      }
    }

    // 2. Prioritas 2: HuggingFace Inference API FLUX.1-schnell (jika ada HF_TOKEN gratis)
    if (hfToken) {
      try {
        const hfRes = await fetch('https://router.huggingface.co/hf-inference/models/black-forest-labs/FLUX.1-schnell', {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${hfToken}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            inputs: cleanAiPrompt,
            parameters: { width, height, num_inference_steps: 4 }
          }),
          signal: AbortSignal.timeout(25000)
        });
        if (hfRes.ok) {
          const buf = Buffer.from(await hfRes.arrayBuffer());
          try { fs.writeFileSync(cacheFile, buf); } catch (_) {}
          return new NextResponse(buf, {
            headers: {
              'Content-Type': hfRes.headers.get('content-type') || 'image/jpeg',
              'Cache-Control': 'public, max-age=86400',
              'X-Visual-Source': 'huggingface_flux_schnell'
            }
          });
        }
      } catch (e: any) {
        console.warn('HF FLUX warning:', e.message);
      }
    }

    // 3. Prioritas 3: Pollinations Classic Free (tanpa key, jika kuota IP sedang tersedia)
    try {
      const pollUrl = `https://image.pollinations.ai/prompt/${encodeURIComponent(cleanAiPrompt)}?width=${width}&height=${height}&seed=${seed}&nologo=true`;
      const imgRes = await fetch(pollUrl, {
        headers: { 'User-Agent': USER_AGENT },
        signal: AbortSignal.timeout(12000)
      });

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
    } catch (err: any) {
      console.warn(`Pollinations free scene ${sceneIdx} rate-limited/timeout:`, err.message);
    }

    // 4. Prioritas 4 (Anti-Blank): Pexels Photo HD sesuai topik sejarah/alam/budaya
    const pexelsApiKey = process.env.PEXELS_API_KEY;
    if (pexelsApiKey) {
      try {
        const query = (prompt || 'ancient temple indonesia mountain').replace(/[^\w\s]/gi, ' ').trim();
        const searchPhoto = async (q: string) => {
          const url = `https://api.pexels.com/v1/search?query=${encodeURIComponent(q)}&orientation=${orientation}&per_page=10&page=1`;
          const r = await fetch(url, {
            headers: { Authorization: pexelsApiKey, 'User-Agent': USER_AGENT },
            signal: AbortSignal.timeout(6000)
          });
          if (!r.ok) return '';
          const d = await r.json();
          const photos = d.photos || [];
          if (photos.length > 0) {
            const picked = photos[sceneIdx % photos.length];
            return picked?.src?.large2x || picked?.src?.large || '';
          }
          return '';
        };

        let photoUrl = await searchPhoto(query);
        if (!photoUrl) {
          const eduFallbacks = ['indonesia temple nature', 'green mountain mist forest', 'traditional javanese culture', 'ancient stone ruins'];
          photoUrl = await searchPhoto(eduFallbacks[sceneIdx % eduFallbacks.length]);
        }

        if (photoUrl) {
          const pRes = await fetch(photoUrl, { headers: { 'User-Agent': USER_AGENT } });
          if (pRes.ok) {
            const buf = await pRes.arrayBuffer();
            return new NextResponse(buf, {
              headers: {
                'Content-Type': 'image/jpeg',
                'Cache-Control': 'public, max-age=3600',
                'X-Visual-Source': 'pexels_topic_fallback',
                'X-RateLimit-Notice': 'Pollinations free limit reached; add free HF_TOKEN or POLLINATIONS_API_KEY for 100% pure AI art'
              }
            });
          }
        }
      } catch (_) {}
    }
  }

  // === MODE 2: VIDEO B-ROLL PEXELS (EDUKASI & ALAM) ===
  try {
    const pexelsApiKey = process.env.PEXELS_API_KEY;
    let videoLink = '';

    if (pexelsApiKey) {
      const cleanPrompt = prompt.replace(/[^\w\s]/gi, ' ').trim().replace(/\s+/g, ' ');
      const fetchPexelsVideo = async (q: string) => {
        try {
          const url = `https://api.pexels.com/videos/search?query=${encodeURIComponent(q)}&orientation=${orientation}&per_page=15&page=1`;
          const res = await fetch(url, {
            headers: { Authorization: pexelsApiKey, 'User-Agent': USER_AGENT },
            signal: AbortSignal.timeout(6000)
          });
          if (!res.ok) return '';
          const data = await res.json();
          const videos = data.videos || [];
          if (videos.length > 0) {
            const picked = videos[sceneIdx % videos.length];
            const file = picked?.video_files?.find(
              (f: any) => (f.quality === 'hd' || f.width >= 720) && f.file_type === 'video/mp4'
            ) || picked?.video_files?.[0];
            return file?.link || '';
          }
        } catch (_) {}
        return '';
      };

      videoLink = await fetchPexelsVideo(cleanPrompt);
      if (!videoLink) {
        const eduVideoFallbacks = ['indonesia mountain mist', 'ancient temple architecture', 'tropical forest sunrise', 'historical monument'];
        videoLink = await fetchPexelsVideo(eduVideoFallbacks[sceneIdx % eduVideoFallbacks.length]);
      }
    }

    if (!videoLink) {
      const pool = orientation === 'portrait' ? FALLBACK_VIDEOS.portrait : FALLBACK_VIDEOS.landscape;
      videoLink = pool[sceneIdx % pool.length];
    }

    const videoResponse = await fetch(videoLink, {
      headers: { 'User-Agent': USER_AGENT, 'Accept': 'video/mp4,video/*;q=0.9,*/*;q=0.8' }
    });
    if (!videoResponse.ok) return NextResponse.redirect(videoLink);

    return new NextResponse(videoResponse.body, {
      headers: {
        'Content-Type': videoResponse.headers.get('content-type') || 'video/mp4',
        'Cache-Control': 'public, max-age=7200',
        'X-Visual-Source': 'pexels_video'
      }
    });
  } catch (error) {
    const pool = orientation === 'portrait' ? FALLBACK_VIDEOS.portrait : FALLBACK_VIDEOS.landscape;
    return NextResponse.redirect(pool[sceneIdx % pool.length]);
  }
}
