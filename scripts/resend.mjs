import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';
import ffmpegStatic from 'ffmpeg-static';

const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const TELEGRAM_CHAT_ID = process.env.TELEGRAM_CHAT_ID;

if (!TELEGRAM_BOT_TOKEN || !TELEGRAM_CHAT_ID) {
  throw new Error('TELEGRAM_BOT_TOKEN dan TELEGRAM_CHAT_ID wajib diisi di .env!');
}

const ROOT = process.cwd();
const inputVideo = path.join(ROOT, 'latest_shorts.mp4');
const compactVideo = path.join(ROOT, 'latest_shorts_tg.mp4');
const lastScriptFile = path.join(ROOT, 'data', 'last-script.json');

if (!fs.existsSync(inputVideo)) {
  throw new Error('File latest_shorts.mp4 tidak ditemukan!');
}

console.log('1. Mengompresi video agar di bawah batas 50 MB Telegram...');
spawnSync(
  ffmpegStatic,
  [
    '-y', '-i', inputVideo,
    '-c:v', 'libx264', '-preset', 'fast',
    '-crf', '26', '-maxrate', '2800k', '-bufsize', '5600k',
    '-movflags', '+faststart',
    '-c:a', 'copy',
    compactVideo
  ],
  { stdio: 'inherit' }
);

const sizeMb = (fs.statSync(compactVideo).size / (1024 * 1024)).toFixed(2);
console.log(`   Ukuran siap kirim: ${sizeMb} MB`);

let scriptData = {
  selected_topic: 'Api Biru Kawah Ijen',
  youtube_title: 'Misteri Api Biru Kawah Ijen: Fakta Ilmiah yang Jarang Diketahui!',
  youtube_description: 'Fenomena api biru abadi di Kawah Ijen Banyuwangi.',
  youtube_tags: '#edukasi #faktaunik #sains #kawahijen #indonesia #shorts #baylog',
  facebook_caption: 'Tahukah kamu mengapa api di Kawah Ijen berwarna biru menyala?',
  pinned_comment: 'Ada yang sudah pernah melihat langsung fenomena Api Biru di Kawah Ijen?',
  comment_reply_templates: []
};

if (fs.existsSync(lastScriptFile)) {
  try {
    scriptData = { ...scriptData, ...JSON.parse(fs.readFileSync(lastScriptFile, 'utf-8')) };
  } catch (_) {}
}

console.log('2. Mengirim video ke Telegram...');
const caption = [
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
form.append('video', new Blob([fs.readFileSync(compactVideo)], { type: 'video/mp4' }), 'kawah_ijen.mp4');

const res = await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendVideo`, {
  method: 'POST',
  body: form
});

if (!res.ok) {
  console.error('Gagal kirim video:', await res.text());
  process.exit(1);
}
console.log('✅ Video berhasil terkirim ke Telegram!');

const replies = (scriptData.comment_reply_templates || [])
  .map((r, idx) => `${idx + 1}. *${r.scenario}:*\n_${r.reply}_`)
  .join('\n\n');

const helperMsg = [
  `💬 *Siap Copy-Paste Komentar (${scriptData.selected_topic})*`,
  ``,
  `📌 *Pinned Comment:*`,
  `${scriptData.pinned_comment}`,
  ``,
  `🗣️ *Template Jawaban Penonton:*`,
  replies || 'Terima kasih sudah menonton! Senang pembahasan ilmiah ini bisa menambah wawasan bersama.'
].join('\n').slice(0, 3800);

await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    chat_id: TELEGRAM_CHAT_ID,
    text: helperMsg,
    parse_mode: 'Markdown'
  })
});
console.log('✅ Template balasan komentar juga sudah terkirim!');