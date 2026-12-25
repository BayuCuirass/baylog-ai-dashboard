import fs from 'fs';
import path from 'path';
import { execFileSync, execSync, spawnSync } from 'child_process';
import { GoogleGenerativeAI } from '@google/generative-ai';
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';
import googleTTS from 'google-tts-api';
import ffmpegStatic from 'ffmpeg-static';

const FFMPEG_BIN = ffmpegStatic || 'ffmpeg';
const GEMINI_API_KEY = process.env.GEMINI_API_KEY || '';
const GROQ_API_KEY = process.env.GROQ_API_KEY || '';
const PEXELS_API_KEY = process.env.PEXELS_API_KEY || '';
const PIXABAY_API_KEY = process.env.PIXABAY_API_KEY || '';
const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const TELEGRAM_CHAT_ID = process.env.TELEGRAM_CHAT_ID;

// Default FALSE agar video keluar bersih siap diberi subtitle sendiri di CapCut.
const BURN_SUBTITLES = (process.env.BURN_SUBTITLES || 'false').toLowerCase() === 'true';

// Pilihan suara: 'id-ID-ArdiNeural' (cowok) atau 'id-ID-GadisNeural' (cewek)
const TTS_VOICE = (process.env.TTS_VOICE || 'id-ID-ArdiNeural').trim();
// Tempo santai & jelas agar tidak terdengar buru-buru (contoh: '-3%', '-5%', '+0%')
const TTS_RATE = (process.env.TTS_RATE || '-3%').trim();

// Mendukung:
//   node --env-file=.env scripts/autopilot.mjs
//   node --env-file=.env scripts/autopilot.mjs "Paus 52 Hertz"
//   node --env-file=.env scripts/autopilot.mjs --3min "Mekanisme Antikythera"
const rawArgs = process.argv.slice(2);
const IS_3MIN_MODE = rawArgs.includes('--3min');
const REQUESTED_TOPIC = (
  rawArgs.filter((a) => a !== '--3min').join(' ') ||
  process.env.FORCE_TOPIC ||
  ''
).trim();

if (!GEMINI_API_KEY && !GROQ_API_KEY) {
  throw new Error('GEMINI_API_KEY atau GROQ_API_KEY wajib diisi di .env!');
}

const ROOT = process.cwd();
const TMP_DIR = path.join(ROOT, '.tmp_autopilot');
const DATA_DIR = path.join(ROOT, 'data');
const LOCAL_FOOTAGE_DIR = path.join(ROOT, 'footage');
const TOPIC_HISTORY_FILE = path.join(DATA_DIR, 'topic-history.json');
const VIDEO_HISTORY_FILE = path.join(DATA_DIR, 'video-history.json');
const LAST_SCRIPT_FILE = path.join(DATA_DIR, 'last-script.json');

fs.mkdirSync(TMP_DIR, { recursive: true });
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(LOCAL_FOOTAGE_DIR, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function withTimeout(promise, ms, label) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(`Timeout ${label} (${ms}ms)`)), ms))
  ]);
}

function loadJsonArray(filePath) {
  if (!fs.existsSync(filePath)) return [];
  try { return JSON.parse(fs.readFileSync(filePath, 'utf-8')); } catch { return []; }
}

function saveJsonArray(filePath, list, maxItems = 400) {
  fs.writeFileSync(filePath, JSON.stringify(list.slice(-maxItems), null, 2));
}

function hexToAssBgr(hex) {
  const clean = (hex || '#FACC15').replace('#', '').trim();
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return '&H0015CCFA';
  const r = clean.slice(0, 2);
  const g = clean.slice(2, 4);
  const b = clean.slice(4, 6);
  return `&H00${b}${g}${r}`.toUpperCase();
}

// Hanya blokir klip template tombol/greenscreen/watermark agar katalog footage jauh lebih luas & leluasa
const BANNED_VIDEO_WORDS = [
  'subscribe', 'greenscreen', 'green screen', 'watermark', 'lower third', 'intro template'
];
const BANNED_ABSTRACT_VISUAL_TERMS = [
  'abstract', 'thinking person', 'clock time lapse', 'dark abyss', 'blue light',
  'concept', 'energy', 'frequency', 'nerve signal'
];

function isCleanClip(metaText) {
  const lower = (metaText || '').toLowerCase();
  return !BANNED_VIDEO_WORDS.some((bad) => lower.includes(bad));
}

function sanitizeVisualQueries(queries) {
  const seen = new Set();
  return (Array.isArray(queries) ? queries : [queries])
    .map((query) => String(query || '').replace(/[^\w\s-]/g, ' ').replace(/\s+/g, ' ').trim())
    .filter((query) => {
      const normalized = query.toLowerCase();
      if (!normalized || normalized.length < 3 || seen.has(normalized)) return false;
      if (BANNED_ABSTRACT_VISUAL_TERMS.some((term) => normalized.includes(term))) return false;
      seen.add(normalized);
      return true;
    });
}

function scoreRelevance(metaText, tokens, avoidTokens = []) {
  const lower = (metaText || '').toLowerCase();
  let score = 0;
  for (const tok of tokens) {
    if (tok && tok.length > 2 && lower.includes(tok)) score += 10;
  }

  const normalizedMeta = ` ${lower.replace(/[^a-z0-9]+/g, ' ').trim()} `;
  for (const bad of avoidTokens) {
    const normalizedBad = String(bad || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (normalizedBad && normalizedMeta.includes(` ${normalizedBad} `)) score -= 5;
  }

  return score;
}

function parseScriptJson(rawText) {
  const withoutThink = String(rawText || '').replace(/<think>[\s\S]*?<\/think>/gi, '');
  const cleaned = withoutThink.replace(/```json|```/gi, '').trim();
  const match = cleaned.match(/\{[\s\S]*\}/);
  let jsonStr = match ? match[0] : cleaned;
  jsonStr = jsonStr.replace(/,\s*([}\]])/g, '$1');
  const data = JSON.parse(jsonStr);
  if (data?.scenes && Array.isArray(data.scenes) && data.scenes.length > 0) {
    return data;
  }
  return null;
}

async function getActiveGroqModels() {
  try {
    const res = await fetch('https://api.groq.com/openai/v1/models', {
      headers: { Authorization: `Bearer ${GROQ_API_KEY}` },
      signal: AbortSignal.timeout(10000)
    });
    if (res.ok) {
      const data = await res.json();
      const ids = (data.data || [])
        .map((m) => m.id)
        .filter(
          (id) =>
            id &&
            !id.includes('whisper') &&
            !id.includes('guard') &&
            !id.includes('tts') &&
            !id.includes('embed') &&
            !id.includes('safeguard') &&
            !id.includes('allam')
        );

      const priority = ids.filter((id) => /llama-4|llama-3\.3|70b|gpt-oss-120b|qwen|gpt-oss-20b|llama-3\.1/i.test(id));
      const fallback = ids.filter((id) => !priority.includes(id));
      const ordered = [...new Set([...priority, ...fallback])];
      if (ordered.length > 0) return ordered.slice(0, 5);
    }
  } catch (_) {}
  return ['meta-llama/llama-4-scout-17b-16e-instruct', 'openai/gpt-oss-120b', 'qwen/qwen3.8-27b', 'llama-3.1-8b-instant'];
}

async function callGroqJson(prompt, label) {
  if (!GROQ_API_KEY) return null;
  const groqModels = await getActiveGroqModels();

  let lastGroqErr = null;
  for (const modelName of groqModels) {
    try {
      console.log(`   Mencoba Groq (${modelName}) [${label}]...`);
      const payload = {
        model: modelName,
        messages: [
          {
            role: 'system',
            content: 'Anda adalah penulis naskah edukasi Indonesia yang akurat, jujur tentang ketidakpastian, dan natural. Jangan mengarang fakta, angka, sumber, kutipan, atau klaim kausal. Ikuti schema dan balas HANYA dengan JSON valid.'
          },
          { role: 'user', content: prompt }
        ],
        temperature: 0.88,
        max_tokens: 8192
      };

      if (/llama|gpt-oss|qwen/i.test(modelName)) {
        payload.response_format = { type: 'json_object' };
      }
      if (/gpt-oss/i.test(modelName)) {
        payload.reasoning_effort = 'low';
      } else if (/qwen/i.test(modelName)) {
        payload.reasoning_effort = 'none';
      }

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

      if (!res.ok) {
        throw new Error(`HTTP ${res.status}: ${await res.text()}`);
      }

      const json = await res.json();
      const content = json?.choices?.[0]?.message?.content || '';
      const parsed = parseScriptJson(content);
      if (parsed) {
        console.log(`   ✅ Berhasil (${label}) oleh Groq (${modelName})`);
        return parsed;
      }
    } catch (err) {
      lastGroqErr = err;
      console.warn(`   Groq ${modelName} dilewati (${err.message})`);
    }
  }

  if (lastGroqErr) throw lastGroqErr;
  return null;
}

async function callAiJson(prompt, label) {
  let lastError = null;

  if (GEMINI_API_KEY) {
    const genAI = new GoogleGenerativeAI(GEMINI_API_KEY);
    const candidateModels = [
      'gemini-3.8-flash',
      'gemini-2.5-flash',
      'gemini-3.7-flash',
      'gemini-4-hydrogen',
      'gemini-flash-latest',
      'gemma-4-31b-it'
    ];

    for (const modelName of candidateModels) {
      try {
        console.log(`   Mencoba ${modelName} [${label}]...`);
        const isGemma = modelName.startsWith('gemma');
        const model = genAI.getGenerativeModel({
          model: modelName,
          generationConfig: isGemma
            ? { temperature: 0.88, maxOutputTokens: 8192 }
            : { responseMimeType: 'application/json', temperature: 0.88, maxOutputTokens: 8192 }
        });

        const res = await withTimeout(model.generateContent(prompt), 50000, modelName);
        const parsed = parseScriptJson(res.response.text());

        if (parsed) {
          console.log(`   ✅ Berhasil (${label}) oleh ${modelName}`);
          return parsed;
        }
      } catch (err) {
        lastError = err;
        console.warn(`   ${modelName} dilewati (${err.status || err.message}), pindah cadangan...`);
        await sleep(1000);
      }
    }
  }

  if (GROQ_API_KEY) {
    try {
      const groqResult = await callGroqJson(prompt, label);
      if (groqResult) return groqResult;
    } catch (err) {
      lastError = err;
      console.warn(`   Groq gagal (${err.message})`);
    }
  }

  throw lastError || new Error(`Semua model AI gagal menyusun ${label}.`);
}

// 8 Pilar Topik Kreatif yang bergiliran otomatis agar tidak pernah monoton
const CREATIVE_PILLARS = [
  {
    name: 'Psikologi & Otak Manusia',
    instruction: 'Pilih SATU topik unik tentang CARA KERJA OTAK, PSIKOLOGI, ATAU PERSEPSI MANUSIA (contoh: kenapa waktu terasa berjalan lebih cepat saat kita dewasa, fenomena Tetris Effect di otak, Capgras Delusion saat otak mengira orang terdekat adalah penipu, False Memory, atau efek musik pada memori).'
  },
  {
    name: 'Misteri Laut Dalam & Makhluk Eksotis',
    instruction: 'Pilih SATU topik unik tentang LAUT DALAM ATAU MAKHLUK LAUT ANEH (contoh: Paus 52-Hertz yang bernyanyi di frekuensi berbeda sehingga tak pernah didengar paus lain, suara misterius The Bloop di Samudra Pasifik, Ubur-ubur Abadi Turritopsis dohrnii, atau ekosistem tanpa cahaya di Palung Mariana).'
  },
  {
    name: 'Sejarah Aneh & Kejadian Nyata yang Terlupakan',
    instruction: 'Pilih SATU kisah SEJARAH NYATA YANG ANEH & JARANG DIBAHAS (contoh: Great Emu War 1932 saat tentara Australia kalah melawan burung emu, Dancing Plague 1518 di Strasbourg, hilangnya awak kapal Mary Celeste, atau kota bawah tanah kuno Derinkuyu yang menampung 20.000 orang).'
  },
  {
    name: 'Luar Angkasa & Paradoks Kosmos',
    instruction: 'Pilih SATU topik mencengangkan tentang LUAR ANGKASA & KOSMOS (contoh: Boötes Void ruang hampa raksasa tempat ratusan galaksi menghilang, hujan berlian di atmosfer Neptunus, Great Attractor yang menarik galaksi Bima Sakti, atau nasib piringan emas Voyager).'
  },
  {
    name: 'Biologi & Evolusi di Luar Nalar',
    instruction: 'Pilih SATU topik tentang BIOLOGI & KEMAMPUAN HEWAN/TUMBUHAN YANG ANEH (contoh: jamur Cordyceps yang membajak sistem saraf semut, Tardigrade makhluk mikroskopis yang selamat di ruang hampa, atau Axolotl yang bisa menumbuhkan ulang sebagian otaknya).'
  },
  {
    name: 'Teknologi, Eksperimen & Sains Sehari-hari',
    instruction: 'Pilih SATU topik tentang EKSPERIMEN SAINS UNIK ATAU LOGIKA TEKNOLOGI SEHARI-HARI (contoh: kenapa rute pesawat di peta terlihat melengkung aneh, proyek mata-mata kucing Acoustic Kitty, atau bagaimana GPS memperhitungkan relativitas waktu Einstein).'
  },
  {
    name: 'Artefak Kuno & Teka-Teki Peradaban',
    instruction: 'Pilih SATU topik tentang ARTEFAK KUNO ATAU PERADABAN MASA LALU (contoh: Mekanisme Antikythera komputer analog berusia 2.000 tahun dari dasar laut Yunani, rahasia beton Romawi kuno yang makin kuat saat kena air laut, atau Garis Nazca di gurun Peru).'
  },
  {
    name: 'Fenomena Bumi & Cuaca Ekstrem (Non-Gunung)',
    instruction: 'Pilih SATU fenomena BUMI, GURUN, SUNGAI, ATAU CUACA ANEH yang BUKAN gunung berapi (contoh: Sailing Stones batu-batu raksasa yang bergerak sendiri meninggalkan jejak di gurun Death Valley, Petir Abadi Catatumbo di Venezuela, atau sungai air asin yang mengalir di dasar Laut Hitam).'
  }
];

const HUMAN_WRITING_RULES = `
ATURAN BAHASA MANUSIA ASLI (ANTI-AI & ANTI-KAKU):
1. Tulis seperti orang Indonesia cerdas yang lagi cerita hal menarik ke temannya secara santai, tenang, tapi bikin penasaran (gaya narasi Kok Bisa / Sepulang Sekolah / Ferry Irwandi).
2. DAFTAR KATA TERLARANG MUTLAK (JANGAN PERNAH DIPAKAI):
   - Klise AI / clickbait murahan: "bayangin deh", "gokilnya lagi", "fakta gilanya", "tunggu dulu", "tahukah kamu", "pernahkah kamu", "penasaran kan", "gas subscribe", "jangan lupa like".
   - Bahasa buku pelajaran / terjemahan kaku: "merupakan", "tersebut", "yakni", "dikarenakan", "mengakibatkan", "fenomena ini", "dapat disimpulkan", "oleh karena itu", "sangat menakjubkan".
3. GUNAKAN KATA PENGHUBUNG MANUSIA YANG WAJAR:
   - Contoh alami: "Padahal,", "Anehnya,", "Masalahnya,", "Dari situ baru ketahuan,", "Yang jarang orang sadar,", "Pelan-pelan,", "Sampai akhirnya,", "Bukan cuma itu,".
4. RITME KALIMAT BERAGAM & JEDA NAPAS JELAS:
   - Campurkan kalimat pendek (6-9 kata) dengan kalimat penjelas yang mengalir (11-15 kata).
   - Wajib beri tanda koma "," untuk memenggal napas di kalimat yang panjang agar suara narator tidak membaca terlalu cepat.
   - Hindari tanda seru "!" berlebihan (maksimal 1 kali di seluruh naskah).
5. ATURAN VISUAL B-ROLL (WAJIB LITERAL, DILARANG ABSTRAK/MOOD):
   - Setiap adegan wajib punya "visual_subject": satu kalimat pendek bahasa Inggris tentang benda atau aksi fisik yang harus tampak di layar, dan "must_avoid": 2-4 konteks visual salah sasaran.
   - "video_queries" wajib berisi 4 frasa bahasa Inggris 2-3 kata yang hanya menyebut objek/aksi fisik yang mudah ditemukan di stok video; variasikan antar adegan.
   - Dilarang memakai query abstrak/suasana seperti "abstract light waves", "thinking person", "clock time lapse", "dark abyss", "blue light", "concept", "energy", "nerve signal", atau "frequency".
   - "fallback_visual_queries" wajib berisi 4 frasa objek/aksi fisik yang masih relevan dengan topik; jangan gunakan visual abstrak atau mood.
   - Contoh jari keriput kena air: visual_subject "close up of human fingers submerged in clear water", must_avoid ["typing", "smartphone", "manicure", "massage"], video_queries ["hand underwater closeup", "wet fingers water", "washing hands bowl", "water droplets skin"].
6. AKURASI FAKTA (PRIORITAS UTAMA):
   - Semua angka, tanggal, nama, kutipan, mekanisme, dan hubungan sebab-akibat harus benar dan bisa dipertanggungjawabkan; jangan mengarang atau menebak untuk melengkapi cerita.
   - Gunakan hanya klaim yang dapat dipastikan dari pengetahuan tepercaya. Jika kepastian atau datanya terbatas, hilangkan klaim spesifik atau nyatakan batas/ketidakpastiannya dengan jujur.
   - Jangan membuat sumber, penelitian, konsensus, atau kutipan seolah-olah sudah diverifikasi. Jangan menyajikan mitos, teori, atau dugaan sebagai fakta.
   - Hindari angka presisi dan klaim sensasional jika tidak benar-benar diperlukan dan terdukung. Validitas lebih penting daripada hook, twist, ramai, atau suka.
   - Jika membahas skenario rekaan/hipotetis, tandai jelas sebagai kemungkinan, bukan kejadian/fakta yang sudah terjadi.
`;

function normalizeScriptVisuals(scriptData) {
  const fallbackQueries = sanitizeVisualQueries([
    ...(Array.isArray(scriptData.fallback_visual_queries) ? scriptData.fallback_visual_queries : []),
    ...(Array.isArray(scriptData.priority_keywords) ? scriptData.priority_keywords : [])
  ]).slice(0, 4);

  return {
    ...scriptData,
    fallback_visual_queries: fallbackQueries,
    scenes: (Array.isArray(scriptData.scenes) ? scriptData.scenes : [])
      .map((rawScene) => {
        const scene = rawScene && typeof rawScene === 'object' ? rawScene : {};
        const videoQueries = sanitizeVisualQueries([
          ...(Array.isArray(scene.video_queries) ? scene.video_queries : []),
          ...fallbackQueries.slice(0, 2)
        ]).slice(0, 4);
        const mustAvoid = (Array.isArray(scene.must_avoid) ? scene.must_avoid : [])
          .map((term) => String(term || '').toLowerCase().replace(/[^a-z0-9\s-]/g, ' ').replace(/\s+/g, ' ').trim())
          .filter(Boolean)
          .slice(0, 4);
        const visualSubject = String(scene.visual_subject || '').trim() || videoQueries[0] || '';

        return {
          ...scene,
          phase: scene.phase || 'story',
          text: String(scene.text || '').trim(),
          visual_subject: visualSubject,
          must_avoid: mustAvoid,
          video_queries: videoQueries
        };
      })
      .filter((scene) => scene.text.length > 0)
  };
}

async function generateScript(topicHistory, requestedTopic, is3Min) {
  const pillar = CREATIVE_PILLARS[topicHistory.length % CREATIVE_PILLARS.length];
  const topicDirective = requestedTopic
    ? `TOPIK WAJIB HARI INI: "${requestedTopic}". Angkat sisi menarik yang dapat dipastikan kebenarannya. Bahas paradoks atau kisah tersembunyi hanya jika didukung fakta tepercaya; jangan memaksakan twist.`
    : `KATEGORI HARI INI: ${pillar.name}.\n${pillar.instruction}\nPENTING: DILARANG memilih topik tentang gunung berapi atau pegunungan! JANGAN ulangi topik yang sudah pernah dibahas: ${JSON.stringify(topicHistory)}. Pilih topik yang klaim utamanya dapat dipertanggungjawabkan; jangan mengada-adakan keunikan demi hook.`;

  let result;
  if (is3Min) {
    const part1Prompt = `
Anda adalah penulis naskah dokumenter pendek Indonesia dengan gaya bahasa manusia yang alami dan enak didengar.
Ini adalah BAGIAN 1 dari 2 untuk episode berdurasi ~2,5-3 menit.
Buat metadata video + TEPAT 13 adegan pertama (panjang kalimat bervariasi antara 7-14 kata).
${topicDirective}
${HUMAN_WRITING_RULES}

ALUR BAGIAN 1 (ADEGAN 1-13):
- Adegan 1-2 (phase: "hook"): Buka dengan fakta atau kejadian nyata yang menarik dan terverifikasi; jangan membesar-besarkan kontras.
- Adegan 3-10 (phase: "story"): Bangun alur cerita dari permukaan menuju mekanisme ilmiah/sejarahnya dengan bahasa sehari-hari yang jernih.
- Adegan 11-13 (phase: "twist"): Jika ada bukti kuat, ungkap fakta yang mengubah cara pandang; jika tidak, lanjutkan penjelasan terverifikasi tanpa twist buatan.

Output JSON murni:
{
  "selected_topic": "Nama topik singkat",
  "highlight_color_hex": "#FACC15",
  "fallback_visual_queries": ["concrete object 1", "concrete object 2", "concrete object 3", "concrete object 4"],
  "priority_keywords": ["keyword1", "keyword2", "keyword3"],
  "youtube_title": "Judul natural yang bikin penasaran (maks 60 karakter) + 1 emoji",
  "youtube_description": "2-3 kalimat ringkasan cerita dengan bahasa manusia yang enak dibaca.",
  "youtube_tags": "#faktaunik #sains #sejarah #ceritamenarik #edukasi",
  "facebook_caption": "Kalimat pembuka diskusi santai untuk caption Facebook Reels...",
  "pinned_comment": "Komentar sematan hangat untuk memancing obrolan penonton",
  "comment_reply_templates": [
    {
      "scenario": "Jika penonton menjawab pertanyaan di akhir video",
      "reply": "Balasan santai seperti sesama teman + tambahan 1 fakta singkat"
    },
    {
      "scenario": "Jika penonton bertanya detail fakta atau sumbernya",
      "reply": "Penjelasan ringkas, ramah, dan mudah dipahami"
    }
  ],
  "scenes": [
    {
      "phase": "hook",
      "text": "Kalimat pembuka natural...",
      "visual_subject": "short concrete English phrase describing a physical object or action",
      "must_avoid": ["wrong context 1", "wrong context 2"],
      "video_queries": ["Concrete Visual 1", "Concrete Visual 2", "Concrete Visual 3", "Concrete Visual 4"]
    }
  ]
}`;

    const part1 = await callAiJson(part1Prompt, 'Bagian 1/2: Adegan 1-13');
    const firstHalfText = part1.scenes.map((s, i) => `${i + 1}. ${s.text}`).join('\n');

    const part2Prompt = `
Anda sedang melanjutkan naskah dokumenter santai tentang "${part1.selected_topic}".
Berikut 13 adegan pertama yang SUDAH ditulis:
${firstHalfText}

Sekarang tulis BAGIAN 2 (TEPAT 13 adegan lanjutan, panjang kalimat bervariasi 7-14 kata) yang menyambung mulus dari kalimat ke-13 di atas.
${HUMAN_WRITING_RULES}

ALUR BAGIAN 2 (ADEGAN 14-26):
- Adegan 1-6 (phase: "twist"): Tambahkan fakta terverifikasi tentang "${part1.selected_topic}"; jangan memaksakan fakta tersembunyi atau twist.
- Adegan 7-11 (phase: "story"): Kaitkan dampaknya ke kehidupan manusia hanya jika didukung bukti; tandai jelas skenario hipotetis sebagai kemungkinan.
- Adegan 12 (phase: "story"): Satu kalimat penutup cerita yang tenang dan berkesan.
- Adegan 13 (phase: "ending"): Ajakan subscribe yang wajar dan santai, langsung disambung satu pertanyaan terbuka untuk kolom komentar.

Output JSON murni:
{
  "scenes": [
    {
      "phase": "twist",
      "text": "Kalimat lanjutan adegan 14...",
      "visual_subject": "short concrete English phrase describing a physical object or action",
      "must_avoid": ["wrong context 1", "wrong context 2"],
      "video_queries": ["Concrete Visual 1", "Concrete Visual 2", "Concrete Visual 3", "Concrete Visual 4"]
    }
  ]
}`;

    const part2 = await callAiJson(part2Prompt, 'Bagian 2/2: Adegan 14-26');
    result = {
      ...part1,
      scenes: [...part1.scenes, ...part2.scenes]
    };
  } else {
    const dailyPrompt = `
Anda adalah penulis naskah dokumenter pendek Indonesia dengan gaya bahasa manusia yang alami, santai, dan enak didengar.
Buat TEPAT 12 adegan (panjang kalimat bervariasi antara 7-14 kata) sehingga total durasi video pas di **60-65 detik (1 menit 5 detik)**.
${topicDirective}
${HUMAN_WRITING_RULES}

ALUR 12 ADEGAN:
- Adegan 1 (phase: "hook"): Buka dengan fakta atau kenyataan unik yang terverifikasi; jangan membesar-besarkan kontras.
- Adegan 2-6 (phase: "story"): Jelaskan proses sains, sejarah, atau psikologi di baliknya dengan bahasa obrolan sehari-hari yang jernih.
- Adegan 7-10 (phase: "twist"): Sampaikan fakta tambahan yang terverifikasi; balik anggapan umum hanya jika bukti memang mendukungnya.
- Adegan 11 (phase: "story"): Satu kalimat kesimpulan yang tenang dan membekas.
- Adegan 12 (phase: "ending"): Ajakan subscribe yang wajar dan santai, langsung disambung satu pertanyaan spesifik untuk memancing komentar (contoh: "Kalau kamu suka bahasan unik kayak gini, boleh banget subscribe biar nggak kelewat cerita berikutnya. Kalau menurutmu gimana?").

ATURAN VISUAL & SEO:
- "fallback_visual_queries": array berisi 4 frasa objek/aksi fisik berbahasa Inggris yang sesuai topik; hindari visual abstrak seperti "thinking person", "clock time lapse", atau "abstract light waves".
- "priority_keywords": array berisi 3-5 kata kunci lowercase untuk mendeteksi klip lokal/arsip.
- "youtube_tags": 5-6 tagar TOPIK SPESIFIK tanpa tag sampah seperti #fyp atau #viral.

Output JSON murni:
{
  "selected_topic": "Nama topik singkat",
  "highlight_color_hex": "#FACC15",
  "fallback_visual_queries": ["concrete object 1", "concrete object 2", "concrete object 3", "concrete object 4"],
  "priority_keywords": ["keyword1", "keyword2", "keyword3"],
  "youtube_title": "Judul natural yang bikin penasaran (maks 60 karakter) + 1 emoji",
  "youtube_description": "2-3 kalimat ringkasan cerita dengan bahasa manusia yang enak dibaca.",
  "youtube_tags": "#faktaunik #sains #psikologi #ceritamenarik #edukasi",
  "facebook_caption": "Kalimat pembuka diskusi santai untuk caption Facebook Reels...",
  "pinned_comment": "Komentar sematan hangat untuk memancing obrolan penonton",
  "comment_reply_templates": [
    {
      "scenario": "Jika penonton menjawab pertanyaan di akhir video",
      "reply": "Balasan santai seperti sesama teman + tambahan 1 fakta singkat"
    },
    {
      "scenario": "Jika penonton bertanya detail fakta atau sumbernya",
      "reply": "Penjelasan ringkas, ramah, dan mudah dipahami"
    }
  ],
  "scenes": [
    {
      "phase": "hook",
      "text": "Kalimat pembuka natural...",
      "visual_subject": "short concrete English phrase describing a physical object or action",
      "must_avoid": ["wrong context 1", "wrong context 2"],
      "video_queries": ["Concrete Visual 1", "Concrete Visual 2", "Concrete Visual 3", "Concrete Visual 4"]
    }
  ]
}`;

    result = await callAiJson(dailyPrompt, `Naskah Kreatif (${pillar.name})`);
  }

  return normalizeScriptVisuals(result);
}

function getLocalFootagePool(priorityTokens) {
  if (!fs.existsSync(LOCAL_FOOTAGE_DIR) || priorityTokens.length === 0) return [];
  const results = [];

  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (/\.(mp4|mov|webm|mkv)$/i.test(entry.name)) {
        const rel = path.relative(LOCAL_FOOTAGE_DIR, fullPath).toLowerCase();
        const matchesTopic = priorityTokens.some((tok) => tok && rel.includes(tok));
        if (matchesTopic) {
          results.push({ id: `local_${rel}`, localPath: fullPath, source: 'Local Real Footage' });
        }
      }
    }
  }

  walk(LOCAL_FOOTAGE_DIR);
  return results;
}

async function searchPexelsVideo(query, orientation, page, usedIds, queryTokens, avoidTokens) {
  if (!PEXELS_API_KEY) return [];
  const orientParam = orientation ? `&orientation=${orientation}` : '';
  const url = `https://api.pexels.com/videos/search?query=${encodeURIComponent(query)}${orientParam}&per_page=25&page=${page}`;

  const res = await fetch(url, {
    headers: { Authorization: PEXELS_API_KEY },
    signal: AbortSignal.timeout(15000)
  });
  if (!res.ok) return [];

  const data = await res.json();
  const candidates = [];

  for (const v of data.videos || []) {
    if (v.duration < 3) continue;
    const uid = `pexels_${v.id}`;
    if (usedIds.has(uid)) continue;
    const meta = `${v.url || ''} ${v.user?.name || ''}`;
    if (!isCleanClip(meta)) continue;

    const files = (v.video_files || [])
      .filter((f) => f.file_type === 'video/mp4' && f.link && (f.width || 0) >= 540)
      .sort((a, b) => (a.width || 9999) - (b.width || 9999));

    const bestFile =
      files.find((f) => f.width >= 720 && f.width <= 1080) ||
      files.find((f) => f.width >= 540 && f.width <= 1440) ||
      files[0];

    if (bestFile?.link) {
      candidates.push({
        id: uid,
        url: bestFile.link,
        thumbUrl: v.image || v.video_pictures?.[0]?.picture || '',
        metaText: meta,
        source: `Pexels (${orientation || 'any'} p${page})`,
        score: scoreRelevance(meta, queryTokens, avoidTokens) + Math.random() * 0.25
      });
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  return candidates.slice(0, 6);
}

async function searchPixabayVideo(query, page, usedIds, queryTokens, avoidTokens) {
  if (!PIXABAY_API_KEY) return [];
  const url = `https://pixabay.com/api/videos/?key=${PIXABAY_API_KEY}&q=${encodeURIComponent(query)}&per_page=25&page=${page}`;

  const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!res.ok) return [];

  const data = await res.json();
  const candidates = [];

  for (const h of data.hits || []) {
    if (h.duration < 3) continue;
    const uid = `pixabay_${h.id}`;
    if (usedIds.has(uid)) continue;
    const meta = `${h.tags || ''} ${h.pageURL || ''}`;
    if (!isCleanClip(meta)) continue;

    const link = h.videos?.medium?.url || h.videos?.large?.url || h.videos?.small?.url;
    if (link) {
      candidates.push({
        id: uid,
        url: link,
        thumbUrl:
          h.videos?.medium?.thumbnail ||
          h.videos?.small?.thumbnail ||
          h.videos?.large?.thumbnail ||
          h.videos?.tiny?.thumbnail ||
          '',
        metaText: meta,
        source: `Pixabay (p${page})`,
        score: scoreRelevance(meta, queryTokens, avoidTokens) + Math.random() * 0.25
      });
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  return candidates.slice(0, 6);
}

async function searchWikimediaRealVideo(query, usedIds, queryTokens, avoidTokens) {
  const url = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(
    `filetype:video ${query}`
  )}&gsrnamespace=6&gsrlimit=20&prop=imageinfo&iiprop=url|size|mime|thumburl&iiurlwidth=640&format=json&origin=*`;

  const res = await fetch(url, {
    headers: { 'User-Agent': 'BayLogDocumentaryBot/1.0 (https://github.com/BayuCuirass)' },
    signal: AbortSignal.timeout(15000)
  });
  if (!res.ok) return [];

  const data = await res.json();
  const pages = Object.values(data?.query?.pages || {});
  const candidates = [];

  for (const page of pages) {
    const uid = `wikimedia_${page.pageid}`;
    if (usedIds.has(uid)) continue;
    const info = page.imageinfo?.[0];
    if (!info?.url || !info?.mime?.startsWith('video/')) continue;
    if ((info.width || 0) < 480) continue;

    const meta = `${page.title || ''} ${info.url || ''}`;
    if (!isCleanClip(meta)) continue;

    candidates.push({
      id: uid,
      url: info.url,
      thumbUrl: info.thumburl || '',
      metaText: meta,
      source: 'Wikimedia Real Footage',
      score: scoreRelevance(meta, queryTokens, avoidTokens)
    });
  }

  candidates.sort((a, b) => b.score - a.score);
  return candidates.slice(0, 6);
}

async function fetchThumbnailAsInlineData(url) {
  if (!url) return null;
  const res = await fetch(url, {
    headers: { 'User-Agent': 'BayLogDocumentaryBot/1.0' },
    signal: AbortSignal.timeout(8000)
  });
  if (!res.ok) return null;

  const rawMimeType = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  const mimeType = rawMimeType === 'image/jpg' ? 'image/jpeg' : rawMimeType;
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(mimeType)) return null;

  const contentLength = Number(res.headers.get('content-length') || 0);
  if (contentLength > 3.5 * 1024 * 1024) return null;
  const buffer = Buffer.from(await res.arrayBuffer());
  if (buffer.length < 1024 || buffer.length > 3.5 * 1024 * 1024) return null;
  return { mimeType, data: buffer.toString('base64') };
}

async function callGeminiVisionPick(scene, topic, candidates) {
  if (!GEMINI_API_KEY || candidates.length === 0) return null;

  let thumbnailFailures = 0;
  const loaded = await Promise.all(candidates.map(async (candidate) => {
    try {
      const image = await fetchThumbnailAsInlineData(candidate.thumbUrl);
      return image ? { candidate, image } : null;
    } catch {
      thumbnailFailures += 1;
      return null;
    }
  }));
  const valid = loaded.filter(Boolean);
  if (thumbnailFailures > 0) {
    console.warn(`      Vision: ${thumbnailFailures} thumbnail tidak dapat dibaca.`);
  }
  if (valid.length === 0) throw new Error('Tidak ada thumbnail yang dapat dievaluasi.');

  const mustAvoid = Array.isArray(scene.must_avoid)
    ? scene.must_avoid.filter(Boolean).join(', ')
    : '';
  const prompt = `You are a strict documentary B-roll editor. Rank these thumbnails by literal visual match.
Topic: "${topic || ''}"
Narration: "${scene.text || ''}"
Required physical subject: "${scene.visual_subject || scene.video_queries?.[0] || topic || ''}"
MUST AVOID: ${mustAvoid || '(none)'}
Score each image from 1 to 10. Give 9-10 only for a clear, direct match to the physical subject.
Give 1-4 for unrelated imagery or anything matching MUST AVOID. Prefer realistic footage that can be cropped vertically.
Return JSON only: {"rankings":[{"index":0,"score":8,"reason":"short reason"}]}`;
  const parts = [{ text: prompt }];
  valid.forEach((entry, index) => {
    parts.push({
      text: `[${index}] source=${entry.candidate.source}; title="${String(entry.candidate.metaText || '').slice(0, 100)}"`
    });
    parts.push({
      inlineData: {
        mimeType: entry.image.mimeType,
        data: entry.image.data
      }
    });
  });

  const genAI = new GoogleGenerativeAI(GEMINI_API_KEY);
  const model = genAI.getGenerativeModel({
    model: 'gemini-2.5-flash',
    generationConfig: {
      responseMimeType: 'application/json',
      temperature: 0.1,
      maxOutputTokens: 1024
    }
  });
  let visionTimeoutId;
  const visionTimeout = new Promise((_, reject) => {
    visionTimeoutId = setTimeout(
      () => reject(new Error('Timeout Gemini Vision thumbnail ranking (20000ms)')),
      20000
    );
  });
  const response = await Promise.race([
    model.generateContent(parts),
    visionTimeout
  ]).finally(() => clearTimeout(visionTimeoutId));
  const text = response.response.text().replace(/```json|```/gi, '').trim();
  const jsonMatch = text.match(/\{[\s\S]*\}/);
  const parsed = JSON.parse(jsonMatch ? jsonMatch[0] : text);
  const rawRankings = Array.isArray(parsed.rankings)
    ? parsed.rankings
    : [{ index: parsed.best_index, score: parsed.score, reason: parsed.reason }];

  const ranked = rawRankings
    .map((item) => {
      const index = Number(item.index);
      const score = Number(item.score);
      if (!Number.isInteger(index) || index < 0 || index >= valid.length || !Number.isFinite(score)) {
        return null;
      }
      return {
        candidate: valid[index].candidate,
        score: Math.max(0, Math.min(10, score)),
        reason: String(item.reason || '')
      };
    })
    .filter(Boolean)
    .sort((a, b) => b.score - a.score);

  if (ranked.length === 0) throw new Error('Gemini Vision mengembalikan ranking kosong/tidak valid.');
  return ranked;
}

async function fetchUniqueSceneVideo(scene, scriptData, outMp4Path, usedIds, sceneIdx, localPool) {
  for (const item of localPool) {
    if (!usedIds.has(item.id)) {
      usedIds.add(item.id);
      fs.copyFileSync(item.localPath, outMp4Path);
      console.log(`      -> Footage OK [${item.source}] (${item.id}); local metadata match`);
      return;
    }
  }

  const sceneQueries = sanitizeVisualQueries(scene.video_queries);
  const fallbackQueries = sanitizeVisualQueries(scriptData.fallback_visual_queries)
    .filter((query) => !sceneQueries.some((sceneQuery) => sceneQuery.toLowerCase() === query.toLowerCase()));
  const queryGroups = [
    { label: 'query scene', queries: sceneQueries },
    { label: 'fallback', queries: fallbackQueries }
  ];
  const mustAvoid = Array.isArray(scene.must_avoid) ? scene.must_avoid : [];
  const seenIds = new Set(usedIds);
  const attemptedDownloadIds = new Set();
  const backupCandidates = new Map();
  let visionEnabled = Boolean(GEMINI_API_KEY);
  let metadataFallbackReason = visionEnabled ? '' : 'GEMINI_API_KEY tidak tersedia';

  if (!sceneQueries.length && scene.visual_subject) {
    const subjectQuery = sanitizeVisualQueries(scene.visual_subject)[0];
    if (subjectQuery) queryGroups[0].queries.push(subjectQuery);
  }
  if (!visionEnabled) {
    console.log('      Vision tidak aktif; memilih berdasarkan ranking metadata.');
  }

  const rememberCandidates = (rankedCandidates, visionReason = '') => {
    for (const item of rankedCandidates) {
      const current = backupCandidates.get(item.candidate.id);
      if (!current || (item.visionScore ?? -1) > (current.visionScore ?? -1)) {
        backupCandidates.set(item.candidate.id, {
          ...item,
          visionReason
        });
      }
    }
  };

  const downloadCandidate = async (item, fallback = false) => {
    const candidate = item.candidate;
    if (usedIds.has(candidate.id) || attemptedDownloadIds.has(candidate.id)) return false;
    attemptedDownloadIds.add(candidate.id);

    const rankLog = item.visionScore === null
      ? `metadata ${candidate.score.toFixed(2)}; ${metadataFallbackReason || item.reason || 'Vision tidak menilai thumbnail'}`
      : `Vision ${item.visionScore}/10${item.reason ? `: ${item.reason}` : ''}${fallback ? ' (cadangan di bawah ambang)' : ''}`;
    console.log(`      -> Mengunduh [${candidate.source}] (${candidate.id}); ${rankLog}`);

    try {
      const vidRes = await fetch(candidate.url, {
        headers: { 'User-Agent': 'BayLogDocumentaryBot/1.0 (https://github.com/BayuCuirass)' },
        signal: AbortSignal.timeout(60000)
      });
      if (!vidRes.ok) throw new Error(`HTTP ${vidRes.status}`);
      const buffer = Buffer.from(await vidRes.arrayBuffer());
      if (buffer.length < 50000) throw new Error('File video terlalu kecil / korup');
      fs.writeFileSync(outMp4Path, buffer);
      usedIds.add(candidate.id);
      console.log(`      -> Footage OK [${candidate.source}] (${candidate.id}) (${(buffer.length / (1024 * 1024)).toFixed(1)} MB); ${rankLog}`);
      return true;
    } catch (err) {
      console.warn(`      -> Gagal unduh ${candidate.id} (${err.message}); mencoba kandidat berikutnya.`);
      return false;
    }
  };

  for (const page of [1, 2]) {
    for (const group of queryGroups) {
      if (group.queries.length === 0) continue;

      const searches = [];
      for (const query of group.queries) {
        const queryTokens = query.toLowerCase().split(/\s+/).filter(Boolean);
        searches.push(
          { query, run: () => searchPexelsVideo(query, 'portrait', page, seenIds, queryTokens, mustAvoid) },
          { query, run: () => searchPexelsVideo(query, '', page, seenIds, queryTokens, mustAvoid) },
          { query, run: () => searchPixabayVideo(query, page, seenIds, queryTokens, mustAvoid) },
          { query, run: () => searchWikimediaRealVideo(query, seenIds, queryTokens, mustAvoid) }
        );
      }

      const results = await Promise.allSettled(searches.map((search) => search.run()));
      const candidates = [];
      results.forEach((result, index) => {
        if (result.status === 'fulfilled') {
          candidates.push(...result.value);
        } else {
          console.warn(`      Pencarian metadata gagal untuk "${searches[index].query}": ${result.reason?.message || result.reason}`);
        }
      });

      const uniqueCandidates = new Map();
      candidates
        .filter((candidate) => !usedIds.has(candidate.id) && !seenIds.has(candidate.id))
        .sort((a, b) => b.score - a.score)
        .forEach((candidate) => {
          if (!uniqueCandidates.has(candidate.id)) uniqueCandidates.set(candidate.id, candidate);
        });
      const topCandidates = [...uniqueCandidates.values()].slice(0, 6);
      if (!topCandidates.length) continue;
      topCandidates.forEach((candidate) => seenIds.add(candidate.id));

      console.log(`      ${group.label} page=${page}: menilai ${topCandidates.length} kandidat.`);
      let visionRanked = null;
      if (visionEnabled) {
        try {
          visionRanked = await callGeminiVisionPick(scene, scriptData.selected_topic, topCandidates);
        } catch (err) {
          metadataFallbackReason = `Vision gagal (${String(err?.message || err).slice(0, 120)})`;
          console.warn(`      ${metadataFallbackReason}; lanjut dengan ranking metadata untuk adegan ini.`);
          visionEnabled = false;
        }
      }

      if (visionRanked?.length) {
        const rankedItems = visionRanked.map((entry) => ({
          candidate: entry.candidate,
          visionScore: entry.score,
          reason: entry.reason
        }));
        rememberCandidates(rankedItems);
        const rankedIds = new Set(rankedItems.map((item) => item.candidate.id));
        rememberCandidates(topCandidates
          .filter((candidate) => !rankedIds.has(candidate.id))
          .map((candidate) => ({
            candidate,
            visionScore: null,
            reason: 'thumbnail tidak tersedia'
          })));
        const approved = rankedItems.filter((item) => item.visionScore >= 6);
        if (!approved.length) {
          const best = rankedItems[0];
          console.log(`      Vision tidak menemukan kandidat >= 6/10 (${best.visionScore}/10); lanjut ke query/page berikutnya.`);
          continue;
        }
        for (const item of approved) {
          if (await downloadCandidate(item)) return;
        }
        continue;
      }

      const metadataRanked = topCandidates.map((candidate) => ({
        candidate,
        visionScore: null,
        reason: ''
      }));
      rememberCandidates(metadataRanked);
      for (const item of metadataRanked) {
        if (await downloadCandidate(item)) return;
      }
    }
  }

  const lastResortCandidates = [...backupCandidates.values()]
    .filter((item) => !usedIds.has(item.candidate.id) && !attemptedDownloadIds.has(item.candidate.id))
    .sort((a, b) => {
      if (a.visionScore !== null && b.visionScore === null) return -1;
      if (a.visionScore === null && b.visionScore !== null) return 1;
      return (b.visionScore ?? b.candidate.score) - (a.visionScore ?? a.candidate.score);
    });

  for (const item of lastResortCandidates) {
    if (await downloadCandidate(item, item.visionScore !== null)) return;
  }

  throw new Error(`Tidak ditemukan video unik yang dapat digunakan pada adegan ${sceneIdx + 1}.`);
}

function getMediaDuration(filePath) {
  const probe = spawnSync(FFMPEG_BIN, ['-i', filePath], { encoding: 'utf-8' });
  const output = (probe.stderr || '') + (probe.stdout || '');
  const match = output.match(/Duration:\s*(\d+):(\d+):(\d+\.\d+)/);
  if (match) {
    return Math.max(0.5, parseFloat(match[1]) * 3600 + parseFloat(match[2]) * 60 + parseFloat(match[3]));
  }
  return 4.5;
}

async function synthesizeNaturalBlock(paragraphText, blockIdx) {
  const rawMp3 = path.join(TMP_DIR, `block_raw_${blockIdx}.mp3`);
  const warmWav = path.join(TMP_DIR, `block_warm_${blockIdx}.wav`);

  let wordTimings = null;
  let edgeSuccess = false;

  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const subDir = path.join(TMP_DIR, `tts_block_${blockIdx}_${attempt}`);
      fs.mkdirSync(subDir, { recursive: true });
      const tts = new MsEdgeTTS();
      await withTimeout(
        tts.setMetadata(TTS_VOICE, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3, 'id-ID'),
        8000,
        'EdgeTTS metadata'
      );
      const result = await withTimeout(
        tts.toFile(subDir, paragraphText, { rate: TTS_RATE, pitch: '+0Hz' }),
        24000,
        `EdgeTTS block ${blockIdx + 1}`
      );
      fs.copyFileSync(result.audioFilePath, rawMp3);

      if (result.metadataFilePath && fs.existsSync(result.metadataFilePath)) {
        try {
          const metaRaw = JSON.parse(fs.readFileSync(result.metadataFilePath, 'utf-8'));
          const entries = Array.isArray(metaRaw) ? metaRaw : metaRaw.Metadata || [];
          const words = entries
            .filter((e) => e.Type === 'WordBoundary' && e.Data?.text?.Text)
            .map((e) => ({
              word: e.Data.text.Text.toUpperCase(),
              start: e.Data.Offset / 10000000,
              dur: e.Data.Duration / 10000000
            }));
          if (words.length > 0) wordTimings = words;
        } catch (_) {}
      }
      edgeSuccess = true;
      break;
    } catch (err) {
      console.warn(`   -> Edge TTS blok ${blockIdx + 1} percobaan ${attempt} gagal (${err.message})`);
      await sleep(800);
    }
  }

  if (!edgeSuccess) {
    const parts = await googleTTS.getAllAudioBase64(paragraphText, {
      lang: 'id',
      slow: false,
      host: 'https://translate.google.com',
      timeout: 15000
    });
    fs.writeFileSync(rawMp3, Buffer.concat(parts.map((p) => Buffer.from(p.base64, 'base64'))));
  }

  // Pangkas jeda hening hanya di ujung awal & akhir blok, biarkan jeda antar-kalimat di tengah paragraf alami!
  const audioFilter = [
    'silenceremove=start_periods=1:start_duration=0.04:start_threshold=-48dB',
    'areverse',
    'silenceremove=start_periods=1:start_duration=0.04:start_threshold=-48dB',
    'areverse',
    'highpass=f=85',
    'equalizer=f=210:t=q:w=1.2:g=2.4',
    'equalizer=f=3300:t=q:w=1.4:g=0.8',
    'acompressor=threshold=-18dB:ratio=2.4:attack=14:release=140',
    'loudnorm=I=-16:TP=-1.5:LRA=11'
  ].join(',');

  execSync(
    `"${FFMPEG_BIN}" -y -i "${rawMp3}" -af "${audioFilter}" -ar 44100 -ac 2 "${warmWav}"`,
    { stdio: 'ignore' }
  );

  const duration = getMediaDuration(warmWav);

  if (wordTimings && wordTimings.length > 0) {
    const firstOffset = wordTimings[0].start;
    const rawLastEnd = wordTimings[wordTimings.length - 1].start + wordTimings[wordTimings.length - 1].dur;
    const rawSpan = Math.max(0.3, rawLastEnd - firstOffset);
    const scaleRatio = duration / rawSpan;

    wordTimings = wordTimings.map((w) => ({
      word: w.word,
      start: Math.max(0, (w.start - firstOffset) * scaleRatio),
      dur: Math.max(0.08, w.dur * scaleRatio)
    }));
  }

  return { wavPath: warmWav, duration, wordTimings };
}

function formatAssTime(sec) {
  const safe = Math.max(0, sec);
  const h = Math.floor(safe / 3600);
  const m = String(Math.floor((safe % 3600) / 60)).padStart(2, '0');
  const s = String(Math.floor(safe % 60)).padStart(2, '0');
  const cs = String(Math.min(99, Math.round((safe % 1) * 100))).padStart(2, '0');
  return `${h}:${m}:${s}.${cs}`;
}

function formatSrtTime(sec) {
  const safe = Math.max(0, sec);
  const h = String(Math.floor(safe / 3600)).padStart(2, '0');
  const m = String(Math.floor((safe % 3600) / 60)).padStart(2, '0');
  const s = String(Math.floor(safe % 60)).padStart(2, '0');
  const ms = String(Math.min(999, Math.round((safe % 1) * 1000))).padStart(3, '0');
  return `${h}:${m}:${s},${ms}`;
}

function buildAssHeader(primaryBgrColor) {
  return `[Script Info]
ScriptType: v4.00+
PlayResX: 720
PlayResY: 1280
WrapStyle: 1

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: BayLogSub,Arial,36,${primaryBgrColor},&H00FFFFFF,&H00000000,&H64000000,-1,0,0,0,86,116,1.2,0,1,2.6,1.2,2,50,50,270,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;
}

function buildSceneSubtitles(sceneText, wordTimings, sceneStart, speechDuration) {
  const ass = [];
  const srt = [];

  if (wordTimings && wordTimings.length > 0) {
    for (let i = 0; i < wordTimings.length; i += 4) {
      const group = wordTimings.slice(i, i + 4);
      const start = sceneStart + Math.max(0, group[0].start);
      const last = group[group.length - 1];
      const nextGroupStart = i + 4 < wordTimings.length ? wordTimings[i + 4].start : Math.min(speechDuration, last.start + last.dur + 0.12);
      const end = sceneStart + Math.max(start - sceneStart + 0.25, nextGroupStart);

      const karaoke = group
        .map((w, idx) => {
          const nextStart = idx + 1 < group.length ? group[idx + 1].start : nextGroupStart;
          const spanCs = Math.max(10, Math.round((nextStart - w.start) * 100));
          return `{\\kf${spanCs}}${w.word}`;
        })
        .join(' ');

      const plain = group.map((w) => w.word).join(' ');
      ass.push(`Dialogue: 0,${formatAssTime(start)},${formatAssTime(end)},BayLogSub,,0,0,0,,{\\fad(50,50)}${karaoke}`);
      srt.push({ start, end, text: plain });
    }
    return { ass, srt };
  }

  const rawWords = sceneText.toUpperCase().split(/\s+/).filter(Boolean);
  const weighted = rawWords.map((w) => {
    let weight = Math.max(2, w.replace(/[^A-Z0-9]/g, '').length);
    if (w.endsWith(',')) weight += 3;
    if (/[.?!]$/.test(w)) weight += 5;
    return { word: w, weight };
  });

  const totalWeight = weighted.reduce((sum, item) => sum + item.weight, 0) || 1;
  let localCursor = sceneStart;

  for (let i = 0; i < weighted.length; i += 4) {
    const chunk = weighted.slice(i, i + 4);
    const chunkWeight = chunk.reduce((s, item) => s + item.weight, 0);
    const chunkDur = (chunkWeight / totalWeight) * speechDuration;

    const karaoke = chunk
      .map((item) => {
        const cs = Math.max(10, Math.round(((item.weight / chunkWeight) * chunkDur) * 100));
        return `{\\kf${cs}}${item.word}`;
      })
      .join(' ');

    const plain = chunk.map((item) => item.word).join(' ');
    ass.push(
      `Dialogue: 0,${formatAssTime(localCursor)},${formatAssTime(localCursor + chunkDur)},BayLogSub,,0,0,0,,{\\fad(50,50)}${karaoke}`
    );
    srt.push({ start: localCursor, end: localCursor + chunkDur, text: plain });
    localCursor += chunkDur;
  }

  return { ass, srt };
}

function ensureTelegramSizeLimit(videoPath) {
  const maxBytes = 46 * 1024 * 1024;
  const stat = fs.statSync(videoPath);
  const mb = (stat.size / (1024 * 1024)).toFixed(2);
  console.log(`   Ukuran video akhir: ${mb} MB`);

  if (stat.size <= maxBytes) return videoPath;

  console.log('   Ukuran > 46 MB, mengompresi otomatis agar lolos batas 50 MB Telegram...');
  const compactPath = path.join(TMP_DIR, 'compact_telegram.mp4');
  execSync(
    `"${FFMPEG_BIN}" -y -i "${videoPath}" -c:v libx264 -preset fast -crf 28 -maxrate 1900k -bufsize 3800k -movflags +faststart -c:a copy "${compactPath}"`,
    { stdio: 'ignore' }
  );
  const newMb = (fs.statSync(compactPath).size / (1024 * 1024)).toFixed(2);
  console.log(`   Ukuran setelah kompresi: ${newMb} MB`);
  return compactPath;
}

async function sendToTelegram(videoPath, scriptData, is3Min) {
  if (!TELEGRAM_BOT_TOKEN || !TELEGRAM_CHAT_ID) {
    console.log('Video selesai di:', videoPath);
    return;
  }

  const readyVideoPath = ensureTelegramSizeLimit(videoPath);
  const modeLabel = is3Min ? '🎞️ EPISODE SPESIAL (~2.5-3 MENIT)' : '⚡ EPISODE HARIAN (~60-65 DETIK)';

  const caption = [
    `${modeLabel} (Video Bersih Siap CapCut)`,
    `🎬 *${scriptData.youtube_title}*`,
    ``,
    `📌 *Deskripsi YT:* ${scriptData.youtube_description}`,
    `🏷️ *Tags:* ${scriptData.youtube_tags}`,
    `📘 *Caption FB Pro:* ${scriptData.facebook_caption}`
  ].join('\n').slice(0, 1000);

  const form = new FormData();
  form.append('chat_id', TELEGRAM_CHAT_ID);
  form.append('caption', caption);
  form.append('parse_mode', 'Markdown');
  form.append('video', new Blob([fs.readFileSync(readyVideoPath)], { type: 'video/mp4' }), 'baylog_clean.mp4');

  const res = await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendVideo`, {
    method: 'POST',
    body: form
  });
  if (!res.ok) {
    console.error('Telegram video error:', await res.text());
    return;
  }
  console.log('✅ Video bersih siap CapCut terkirim ke Telegram!');

  const fullScriptText = scriptData.scenes.map((s) => s.text.trim()).join(' ');
  const replies = (scriptData.comment_reply_templates || [])
    .map((r, idx) => `${idx + 1}. *${r.scenario}:*\n_${r.reply}_`)
    .join('\n\n');

  const helperMsg = [
    `📝 *Naskah Lengkap (${scriptData.selected_topic}) — Buat Cek Ejaan Subtitle CapCut:*`,
    `${fullScriptText}`,
    ``,
    `📌 *Pinned Comment:*`,
    `${scriptData.pinned_comment || 'Menurutmu gimana soal hal ini? Tulis di komentar ya!'}`,
    ``,
    `🗣️ *Template Balas Komentar:*`,
    replies || 'Terima kasih sudah mampir! Senang bahasan ini bisa jadi obrolan bareng.'
  ].join('\n').slice(0, 3900);

  await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: TELEGRAM_CHAT_ID,
      text: helperMsg,
      parse_mode: 'Markdown'
    })
  });
}

async function main() {
  const topicHistory = loadJsonArray(TOPIC_HISTORY_FILE);
  const videoHistory = loadJsonArray(VIDEO_HISTORY_FILE);
  const usedVideoIds = new Set(videoHistory);
  const activePillar = CREATIVE_PILLARS[topicHistory.length % CREATIVE_PILLARS.length];

  console.log(
    IS_3MIN_MODE
      ? `1. Menyusun naskah KREATIF 2,5-3 MENIT [Pilar: ${activePillar.name}]...`
      : `1. Menyusun naskah KREATIF 60-65 DETIK [Pilar: ${activePillar.name}]...`
  );

  const scriptData = await generateScript(topicHistory, REQUESTED_TOPIC, IS_3MIN_MODE);
  fs.writeFileSync(LAST_SCRIPT_FILE, JSON.stringify(scriptData, null, 2));

  const highlightAssColor = hexToAssBgr(scriptData.highlight_color_hex);
  const scenes = scriptData.scenes;
  const priorityTokens = (scriptData.priority_keywords || [])
    .map((k) => String(k).toLowerCase().trim())
    .filter(Boolean);
  const localPool = getLocalFootagePool(priorityTokens);

  console.log('Topik terpilih:', scriptData.selected_topic);
  console.log('Jumlah adegan:', scenes.length, '| Suara:', TTS_VOICE, '| Tempo:', TTS_RATE);

  console.log('2. Merekam suara narator bertempo santai & jelas per paragraf...');
  const blockCount = IS_3MIN_MODE ? 6 : 3;
  const chunkSize = Math.ceil(scenes.length / blockCount);
  const blocks = [];
  for (let idx = 0; idx < scenes.length; idx += chunkSize) {
    blocks.push({ startIdx: idx, endIdx: Math.min(scenes.length, idx + chunkSize) });
  }

  const sceneAudioMeta = new Array(scenes.length);

  for (let bIdx = 0; bIdx < blocks.length; bIdx++) {
    const { startIdx, endIdx } = blocks[bIdx];
    const groupScenes = scenes.slice(startIdx, endIdx);
    // Pisahkan antar kalimat dengan newline agar narator mengambil jeda napas alami & tidak mengebut
    const paragraphText = groupScenes.map((s) => s.text.trim()).join('\n');
    const blockAudio = await synthesizeNaturalBlock(paragraphText, bIdx);

    if (blockAudio.wordTimings && blockAudio.wordTimings.length > 0) {
      let wordCursor = 0;
      for (let k = 0; k < groupScenes.length; k++) {
        const globalIdx = startIdx + k;
        const wCount = groupScenes[k].text.trim().split(/\s+/).filter(Boolean).length;
        const nextWordCursor =
          k === groupScenes.length - 1
            ? blockAudio.wordTimings.length
            : Math.min(blockAudio.wordTimings.length, wordCursor + wCount);

        const segStart =
          k === 0
            ? 0
            : Math.max(0, (blockAudio.wordTimings[wordCursor]?.start || 0) - 0.05);
        const segEnd =
          k === groupScenes.length - 1
            ? blockAudio.duration
            : Math.max(segStart + 0.5, (blockAudio.wordTimings[nextWordCursor]?.start || blockAudio.duration) - 0.05);

        const relativeWords = blockAudio.wordTimings
          .slice(wordCursor, nextWordCursor)
          .map((w) => ({
            word: w.word,
            start: Math.max(0, w.start - segStart),
            dur: w.dur
          }));

        sceneAudioMeta[globalIdx] = {
          wavPath: blockAudio.wavPath,
          segStart,
          segDur: Math.max(0.5, segEnd - segStart),
          wordTimings: relativeWords
        };
        wordCursor = nextWordCursor;
      }
    } else {
      const weights = groupScenes.map((s) => Math.max(10, s.text.length));
      const sumW = weights.reduce((a, b) => a + b, 0);
      let cursor = 0;
      for (let k = 0; k < groupScenes.length; k++) {
        const globalIdx = startIdx + k;
        const segDur = (weights[k] / sumW) * blockAudio.duration;
        sceneAudioMeta[globalIdx] = {
          wavPath: blockAudio.wavPath,
          segStart: cursor,
          segDur,
          wordTimings: null
        };
        cursor += segDur;
      }
    }
  }

  console.log('   ✅ Suara narator santai & jelas selesai direkam.');

  const FADE_SEC = 0.30;
  const FINAL_TAIL_PAD = 0.55;
  const clipPaths = [];
  const audioSegPaths = [];
  const clipDurations = [];
  const assEvents = [];
  const srtEntries = [];
  let timelineCursor = 0;

  for (let i = 0; i < scenes.length; i++) {
    const scene = scenes[i];
    const meta = sceneAudioMeta[i];
    const rawVideo = path.join(TMP_DIR, `raw_vid_${i}.mp4`);
    const segWav = path.join(TMP_DIR, `voice_seg_${i}.wav`);
    const clipPath = path.join(TMP_DIR, `clip_${i}.mp4`);
    const isLast = i === scenes.length - 1;

    console.log(`3.${i + 1} Adegan ${i + 1}/${scenes.length}: "${scene.text}"`);
    await fetchUniqueSceneVideo(
      scene,
      scriptData,
      rawVideo,
      usedVideoIds,
      i,
      localPool
    );

    const tailPad = isLast ? FINAL_TAIL_PAD : 0;
    const audioSegDur = meta.segDur + tailPad;

    execSync(
      `"${FFMPEG_BIN}" -y -ss ${meta.segStart.toFixed(3)} -t ${meta.segDur.toFixed(3)} -i "${meta.wavPath}" -af "apad=pad_dur=${tailPad.toFixed(3)}" -t ${audioSegDur.toFixed(3)} -ar 44100 -ac 2 "${segWav}"`,
      { stdio: 'ignore' }
    );

    const clipDur = isLast ? audioSegDur : meta.segDur + FADE_SEC;
    const rawVidDur = getMediaDuration(rawVideo);
    const seekStart = rawVidDur > clipDur + 1.5 ? 1.0 : 0.0;

    execSync(
      `"${FFMPEG_BIN}" -y -stream_loop -1 -ss ${seekStart.toFixed(2)} -i "${rawVideo}" -t ${clipDur.toFixed(3)} -vf "scale=720:1280:force_original_aspect_ratio=increase,crop=720:1280,setsar=1,fps=30,unsharp=5:5:0.55:5:5:0.0,eq=contrast=1.06:saturation=1.12,vignette=angle=PI/5" -an -c:v libx264 -preset fast -crf 22 -pix_fmt yuv420p -video_track_timescale 30000 "${clipPath}"`,
      { stdio: 'ignore' }
    );

    const subs = buildSceneSubtitles(scene.text, meta.wordTimings, timelineCursor, meta.segDur);
    assEvents.push(...subs.ass);
    srtEntries.push(...subs.srt);

    timelineCursor += meta.segDur;
    clipPaths.push(clipPath);
    audioSegPaths.push(segWav);
    clipDurations.push(clipDur);
    await sleep(180);
  }

  const assPath = path.join(ROOT, 'latest_shorts.ass');
  const srtPath = path.join(ROOT, 'latest_shorts.srt');
  const mergedAudio = path.join(TMP_DIR, 'merged_audio.wav');
  const filterGraphFile = path.join(TMP_DIR, 'filter_graph.txt');
  const finalOutput = path.join(ROOT, 'latest_shorts.mp4');

  fs.writeFileSync(assPath, buildAssHeader(highlightAssColor) + assEvents.join('\n'));
  fs.writeFileSync(
    srtPath,
    srtEntries
      .map((e, idx) => `${idx + 1}\n${formatSrtTime(e.start)} --> ${formatSrtTime(e.end)}\n${e.text}\n`)
      .join('\n')
  );

  console.log('4. Merakit video bersih siap CapCut + musik latar ambient...');

  const audioListTxt = path.join(TMP_DIR, 'audios.txt');
  fs.writeFileSync(audioListTxt, audioSegPaths.map((p) => `file '${p.replace(/\\/g, '/')}'`).join('\n'));
  execSync(`"${FFMPEG_BIN}" -y -f concat -safe 0 -i "${audioListTxt}" -c copy "${mergedAudio}"`, { stdio: 'ignore' });

  const inputsArg = clipPaths.map((p) => `-i "${p}"`).join(' ');
  const filterSteps = [];
  let prevLabel = '[0:v]';
  let accOffset = 0;

  for (let i = 1; i < clipPaths.length; i++) {
    accOffset += clipDurations[i - 1] - FADE_SEC;
    const outLabel = i === clipPaths.length - 1 ? '[vout]' : `[v${i}]`;
    filterSteps.push(
      `${prevLabel}[${i}:v]xfade=transition=dissolve:duration=${FADE_SEC.toFixed(2)}:offset=${accOffset.toFixed(3)}${outLabel}`
    );
    prevLabel = outLabel;
  }

  filterSteps.push(
    `sine=f=110:sample_rate=44100,volume=0.014[s1]`,
    `sine=f=164.81:sample_rate=44100,volume=0.010[s2]`,
    `sine=f=220:sample_rate=44100,tremolo=f=0.25:d=0.4,volume=0.008[s3]`,
    `[s1][s2][s3]amix=inputs=3:duration=longest,lowpass=f=250[amb]`,
    `[${clipPaths.length}:a][amb]amix=inputs=2:duration=first,volume=2.1[aout]`
  );

  let videoFilterGraph = filterSteps.join(';\n');
  let finalVideoPad = '[vout]';

  if (BURN_SUBTITLES) {
    const escapedAss = assPath.replace(/\\/g, '/').replace(/:/g, '\\:');
    videoFilterGraph += `;\n[vout]ass='${escapedAss}'[vsub]`;
    finalVideoPad = '[vsub]';
  }

  fs.writeFileSync(filterGraphFile, videoFilterGraph, 'utf-8');

  const safeMetaTitle = String(scriptData.selected_topic || 'BayLog').replace(/"/g, '');
  const targetCrf = IS_3MIN_MODE ? 26 : 25;
  const targetMaxrate = IS_3MIN_MODE ? '2200k' : '3200k';

  execSync(
    `"${FFMPEG_BIN}" -y ${inputsArg} -i "${mergedAudio}" -filter_complex_script "${filterGraphFile}" -map "${finalVideoPad}" -map "[aout]" -metadata title="${safeMetaTitle}" -c:v libx264 -preset fast -crf ${targetCrf} -maxrate ${targetMaxrate} -bufsize 5000k -movflags +faststart -c:a aac -b:a 128k -shortest "${finalOutput}"`,
    { stdio: 'ignore' }
  );

  let telegramOutput = finalOutput;
  const useAutoSub = (process.env.BAYLOG_AUTO_SUB ?? 'true').toLowerCase() === 'true';

  if (useAutoSub) {
    const autoSubOut = path.join(ROOT, 'latest_shorts_sub.mp4');
    const autoCensorScript = path.join(ROOT, 'scripts', 'auto_censor.mjs');
    const args = [
      autoCensorScript,
      finalOutput,
      '--out', autoSubOut,
      '--no-censor',
      '--sub-pos', 'lower',
      '--words', '3',
    ];

    execFileSync(process.execPath, args, { stdio: 'inherit', env: process.env });
    telegramOutput = autoSubOut;
  }

  await sendToTelegram(telegramOutput, scriptData, IS_3MIN_MODE);

  topicHistory.push(scriptData.selected_topic);
  saveJsonArray(TOPIC_HISTORY_FILE, topicHistory, 100);
  saveJsonArray(VIDEO_HISTORY_FILE, [...usedVideoIds], 500);
}

main().catch((err) => {
  console.error('Autopilot gagal:', err);
  process.exit(1);
});
