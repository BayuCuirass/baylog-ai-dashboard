import fs from 'fs';
import path from 'path';
import { GoogleGenerativeAI } from '@google/generative-ai';

const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const TELEGRAM_CHAT_ID = process.env.TELEGRAM_CHAT_ID;
const GEMINI_API_KEY = process.env.GEMINI_API_KEY || '';
const GROQ_API_KEY = process.env.GROQ_API_KEY || '';

if (!TELEGRAM_BOT_TOKEN || !TELEGRAM_CHAT_ID) {
  throw new Error('TELEGRAM_BOT_TOKEN dan TELEGRAM_CHAT_ID wajib diisi di .env!');
}
if (!GEMINI_API_KEY && !GROQ_API_KEY) {
  throw new Error('GEMINI_API_KEY atau GROQ_API_KEY wajib diisi di .env!');
}

const LAST_SCRIPT_FILE = path.join(process.cwd(), 'data', 'last-script.json');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function loadLastScriptContext() {
  if (!fs.existsSync(LAST_SCRIPT_FILE)) return '';
  try {
    const data = JSON.parse(fs.readFileSync(LAST_SCRIPT_FILE, 'utf-8'));
    const narration = (data.scenes || []).map((s) => s.text).join(' ');
    return [
      `Topik Terakhir: ${data.selected_topic || ''}`,
      `Judul: ${data.youtube_title || ''}`,
      `Ringkasan Isi Video: ${narration || data.youtube_description || ''}`
    ].join('\n');
  } catch {
    return '';
  }
}

function parseJsonResponse(raw) {
  const cleaned = raw.replace(/```json|```/gi, '').trim();
  const match = cleaned.match(/\{[\s\S]*\}/);
  return JSON.parse(match ? match[0] : cleaned);
}

async function generateReplies(viewerComment, videoContext) {
  const prompt = `
Anda adalah admin kanal edukasi sains & fakta alam populer "BayLog" di YouTube Shorts & Facebook Reels.
Tugas Anda: buatkan 3 opsi balasan untuk komentar penonton di bawah ini agar sesuai dengan fakta ilmiah video, sopan, hangat, dan memancing interaksi algoritma.

KONTEKS VIDEO:
${videoContext || 'Video dokumenter sains & fenomena alam singkat (BayLog).'}

KOMENTAR PENONTON:
"${viewerComment}"

ATURAN BALASAN:
1. Bahasa Indonesia santai tapi sopan (panggil "Kak" atau tanpa panggilan kaku), tidak menggurui.
2. Akurat secara ilmiah sesuai konteks video.
3. Panjang tiap balasan 1-2 kalimat saja agar pas dibaca di kolom komentar Shorts/Reels.

Output JSON murni:
{
  "detected_topic": "Nama topik singkat dari video/komentar",
  "ramah_edukatif": "Jawaban santun yang meluruskan atau menjelaskan fakta ilmiahnya",
  "singkat_padat": "Jawaban cepat 1 kalimat yang ramah dan jelas",
  "pancing_diskusi": "Jawaban ramah + pertanyaan balik ringan agar penonton membalas lagi"
}`;

  if (GEMINI_API_KEY) {
    const genAI = new GoogleGenerativeAI(GEMINI_API_KEY);
    const models = ['gemini-2.5-flash', 'gemini-3.8-flash', 'gemini-4-hydrogen', 'gemini-2.5-flash-lite'];

    for (const modelName of models) {
      try {
        const model = genAI.getGenerativeModel({
          model: modelName,
          generationConfig: { responseMimeType: 'application/json', temperature: 0.7 }
        });
        const res = await Promise.race([
          model.generateContent(prompt),
          new Promise((_, rej) => setTimeout(() => rej(new Error('Timeout')), 20000))
        ]);
        const parsed = parseJsonResponse(res.response.text());
        if (parsed?.ramah_edukatif) return parsed;
      } catch (_) {}
    }
  }

  if (GROQ_API_KEY) {
    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${GROQ_API_KEY}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: 'llama-3.3-70b-versatile',
        messages: [
          { role: 'system', content: 'Balas HANYA dengan objek JSON valid.' },
          { role: 'user', content: prompt }
        ],
        temperature: 0.7,
        response_format: { type: 'json_object' }
      }),
      signal: AbortSignal.timeout(20000)
    });
    if (res.ok) {
      const json = await res.json();
      const parsed = parseJsonResponse(json?.choices?.[0]?.message?.content || '');
      if (parsed?.ramah_edukatif) return parsed;
    }
  }

  throw new Error('Server AI sedang padat, coba kirim ulang komentarnya beberapa detik lagi.');
}

async function tgApi(method, payload) {
  const res = await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  return res.json();
}

async function handleMessage(msg) {
  if (!msg?.text || String(msg.chat?.id) !== String(TELEGRAM_CHAT_ID)) return;

  const userText = msg.text.trim();
  if (userText === '/start' || userText === '/help') {
    await tgApi('sendMessage', {
      chat_id: TELEGRAM_CHAT_ID,
      parse_mode: 'HTML',
      text: [
        '🤖 <b>Asisten Balas Komentar BayLog Aktif!</b>',
        '',
        '<b>Cara pakai di HP:</b>',
        '1. <b>Reply</b> pesan video yang mau dibalas komentarnya, lalu ketik isi komentar penonton.',
        '2. Atau langsung ketik topik + komentarnya (contoh: <code>Kawah Ijen: ini bahaya ga bang?</code>).',
        '',
        '<i>Tip: Tap kotak teks balasan dari bot untuk langsung menyalin (copy) ke clipboard HP.</i>'
      ].join('\n')
    });
    return;
  }

  await tgApi('sendChatAction', { chat_id: TELEGRAM_CHAT_ID, action: 'typing' });

  const repliedCaption = msg.reply_to_message?.caption || msg.reply_to_message?.text || '';
  const lastScriptCtx = loadLastScriptContext();
  const combinedContext = repliedCaption
    ? `Caption Video yang Di-reply:\n${repliedCaption}\n\n${lastScriptCtx}`
    : lastScriptCtx;

  try {
    const replies = await generateReplies(userText, combinedContext);
    const responseHtml = [
      `💬 <b>Saran Balasan (${escapeHtml(replies.detected_topic || 'BayLog')})</b>`,
      `<i>Tap kotak teks untuk copy otomatis:</i>`,
      '',
      `1️⃣ <b>Ramah &amp; Edukatif:</b>`,
      `<code>${escapeHtml(replies.ramah_edukatif)}</code>`,
      '',
      `2️⃣ <b>Singkat &amp; Padat:</b>`,
      `<code>${escapeHtml(replies.singkat_padat)}</code>`,
      '',
      `3️⃣ <b>Pemancing Diskusi:</b>`,
      `<code>${escapeHtml(replies.pancing_diskusi)}</code>`
    ].join('\n');

    await tgApi('sendMessage', {
      chat_id: TELEGRAM_CHAT_ID,
      reply_to_message_id: msg.message_id,
      parse_mode: 'HTML',
      text: responseHtml
    });
    console.log(`✅ Saran balasan terkirim untuk: "${userText.slice(0, 45)}..."`);
  } catch (err) {
    await tgApi('sendMessage', {
      chat_id: TELEGRAM_CHAT_ID,
      reply_to_message_id: msg.message_id,
      text: `⚠️ Gagal membuat balasan: ${err.message}`
    });
  }
}

async function startPolling() {
  console.log('🤖 Bot Asisten Komentar BayLog berjalan... (Tekan Ctrl+C untuk berhenti)');
  let offset = 0;

  // Lewati pesan lama yang tertumpuk sebelum bot dinyalakan
  try {
    const init = await tgApi('getUpdates', { offset: -1, timeout: 1 });
    if (init.ok && init.result?.length > 0) {
      offset = init.result[init.result.length - 1].update_id + 1;
    }
  } catch (_) {}

  while (true) {
    try {
      const data = await tgApi('getUpdates', { offset, timeout: 25 });
      if (data.ok && Array.isArray(data.result)) {
        for (const update of data.result) {
          offset = update.update_id + 1;
          if (update.message) {
            await handleMessage(update.message);
          }
        }
      }
    } catch (err) {
      console.warn('Koneksi polling terganggu, menyambung ulang...', err.message);
      await sleep(3000);
    }
  }
}

startPolling();