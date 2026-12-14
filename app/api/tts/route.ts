import { NextResponse } from 'next/server';
import { execFile } from 'child_process';
import { promisify } from 'util';
import fs from 'fs';
import path from 'path';
import os from 'os';

const execFileAsync = promisify(execFile);

// Membungkus PCM 24kHz 16-bit mono dari Gemini TTS menjadi file WAV standar agar langsung bisa diputar browser
function pcmToWav(pcmBuffer: Buffer, sampleRate = 24000, numChannels = 1, bitsPerSample = 16): Buffer {
  const byteRate = (sampleRate * numChannels * bitsPerSample) / 8;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const dataSize = pcmBuffer.length;
  const header = Buffer.alloc(44);

  header.write('RIFF', 0);
  header.writeUInt32LE(36 + dataSize, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16); // Subchunk1Size (16 for PCM)
  header.writeUInt16LE(1, 20);  // AudioFormat (1 = PCM)
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36);
  header.writeUInt32LE(dataSize, 40);

  return Buffer.concat([header, pcmBuffer]);
}

export async function POST(req: Request) {
  try {
    const { text, scenes, voice = 'gemini_puck', engine = 'gemini' } = await req.json();

    let fullScript = "";
    if (Array.isArray(scenes) && scenes.length > 0) {
      fullScript = scenes
        .map((s: any) => (s.text || "").replace(/<[^>]+>/g, ' ').replace(/[\{\}\[\]\<\>]/g, ' ').trim())
        .filter(Boolean)
        .join(" ... ");
    } else if (typeof text === 'string' && text.trim().length > 0) {
      fullScript = text.replace(/<[^>]+>/g, ' ').replace(/[\{\}\[\]\<\>]/g, ' ').trim();
    } else {
      return NextResponse.json({ error: "Teks narasi kosong." }, { status: 400 });
    }

    // === 1. GEMINI 2.5 FLASH PREVIEW TTS (ULTRA-NATURAL STORYTELLING INDONESIA!) ===
    const geminiKey = process.env.GEMINI_API_KEY;
    if (geminiKey && (engine === 'gemini' || voice.startsWith('gemini_'))) {
      const geminiVoiceMap: Record<string, string> = {
        gemini_puck: 'Puck',     // Santai, storytelling, ekspresif (mirip kreator Shorts!)
        gemini_charon: 'Charon', // Berat, misterius, cocok cerita konon/horor
        gemini_kore: 'Kore',     // Hangat, ramah, cocok edukasi wanita
        gemini_fenrir: 'Fenrir'  // Tegas, berwibawa, dokumenter
      };
      const voiceName = geminiVoiceMap[voice] || 'Puck';

      try {
        // Beri arahan gaya bicara natural ke Gemini TTS
        const promptText = `Bacakan narasi cerita pendek Indonesia ini dengan gaya santai, ekspresif, intonasi hidup seperti kreator YouTube Shorts (bukan membaca berita kaku), dengan jeda alami di tiap tanda baca:\n\n${fullScript}`;

        const gRes = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-tts:generateContent?key=${geminiKey}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              contents: [{ parts: [{ text: promptText }] }],
              generationConfig: {
                responseModalities: ['AUDIO'],
                speechConfig: {
                  voiceConfig: {
                    prebuiltVoiceConfig: { voiceName }
                  }
                }
              }
            }),
            signal: AbortSignal.timeout(45000)
          }
        );

        if (gRes.ok) {
          const gData = await gRes.json();
          const inlineData = gData.candidates?.[0]?.content?.parts?.[0]?.inlineData;
          if (inlineData?.data) {
            const pcmBuf = Buffer.from(inlineData.data, 'base64');
            const wavBuf = pcmToWav(pcmBuf, 24000, 1, 16);
            return new NextResponse(new Uint8Array(wavBuf), {
              headers: {
                "Content-Type": "audio/wav",
                "X-TTS-Engine": "Gemini-2.5-Flash-TTS",
                "X-TTS-Voice": voiceName
              }
            });
          }
        } else {
          const errTxt = await gRes.text();
          console.warn("Gemini TTS warning:", gRes.status, errTxt.slice(0, 200));
        }
      } catch (e: any) {
        console.warn("Gemini TTS error, trying fallback:", e.message);
      }
    }

    // === 2. ELEVENLABS PREMADE VOICES (eleven_multilingual_v2) ===
    const elevenKey = process.env.ELEVENLABS_API_KEY;
    if (elevenKey && (engine === 'elevenlabs' || voice.startsWith('eleven_'))) {
      const elevenVoiceMap: Record<string, string> = {
        eleven_roger: 'CwhRBWXzGAHq8TQ4Fs17',   // Roger - Laid-Back Casual
        eleven_charlie: 'IKne3meq5aSn9XLyUdCD', // Charlie - Energetic
        eleven_george: 'JBFqnCBsd6RMkjVDRZzb',  // George - Warm Storyteller
        eleven_sarah: 'EXAVITQu4vr4xnSDxMaL'    // Sarah - Confident Female
      };
      const voiceId = elevenVoiceMap[voice] || 'CwhRBWXzGAHq8TQ4Fs17';

      try {
        const elRes = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voiceId}`, {
          method: 'POST',
          headers: {
            'xi-api-key': elevenKey,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            text: fullScript,
            model_id: 'eleven_multilingual_v2',
            voice_settings: { stability: 0.45, similarity_boost: 0.75, style: 0.35 }
          }),
          signal: AbortSignal.timeout(30000)
        });

        if (elRes.ok) {
          const elBuf = await elRes.arrayBuffer();
          return new NextResponse(elBuf, {
            headers: {
              "Content-Type": "audio/mpeg",
              "X-TTS-Engine": "ElevenLabs-Multilingual-v2",
              "X-TTS-Voice": voiceId
            }
          });
        }
      } catch (e: any) {
        console.warn("ElevenLabs warning:", e.message);
      }
    }

    // === 3. FALLBACK: EDGE-TTS ===
    const pythonExe = "D:\\python\\python.exe";
    const runnerScript = path.join(process.cwd(), "lib", "edge_tts_runner.py");
    if (fs.existsSync(pythonExe) && fs.existsSync(runnerScript)) {
      const tempId = Date.now() + "_" + Math.random().toString(36).slice(2, 8);
      const tempInputPath = path.join(os.tmpdir(), `tts_input_${tempId}.txt`);
      const tempOutPath = path.join(os.tmpdir(), `tts_out_${tempId}.mp3`);
      try {
        fs.writeFileSync(tempInputPath, fullScript, 'utf-8');
        await execFileAsync(pythonExe, [runnerScript, tempInputPath, tempOutPath, "id-ID-ArdiNeural"]);
        if (fs.existsSync(tempOutPath)) {
          const audioBuffer = fs.readFileSync(tempOutPath);
          try { fs.unlinkSync(tempInputPath); fs.unlinkSync(tempOutPath); } catch (_) {}
          return new NextResponse(audioBuffer, {
            headers: {
              "Content-Type": "audio/mpeg",
              "X-TTS-Engine": "Edge-TTS-Fallback",
              "X-TTS-Voice": "id-ID-ArdiNeural"
            }
          });
        }
      } catch (_) {}
    }

    return NextResponse.json({ error: "Semua mesin suara gagal merespons." }, { status: 500 });
  } catch (error) {
    console.error('TTS Fatal Error:', error);
    return NextResponse.json({ error: "Gagal membuat suara narasi." }, { status: 500 });
  }
}
