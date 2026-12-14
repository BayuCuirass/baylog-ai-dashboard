import asyncio
import sys
import os
import re
import json
import edge_tts

def clean_speech_text(raw_text: str) -> str:
    """
    Membersihkan teks dari semua tag HTML, XML, atau karakter kode
    sehingga suara hanya membaca narasi murni secara alami.
    """
    clean = re.sub(r'<[^>]+>', ' ', raw_text)
    clean = re.sub(r'[\{\}\[\]\<\>\/]', ' ', clean)
    clean = re.sub(r'\s+([,.\?!])', r'\1', clean)
    clean = re.sub(r'\s+', ' ', clean).strip()
    return clean

def get_prosody_by_energy(energy: str, voice: str):
    """
    Mengatur pitch dan rate dinamis per adegan agar suara terdengar
    santai, ekspresif, dan tidak kaku seperti robot.
    """
    e = (energy or "explain").lower()
    is_ardi = "Ardi" in voice

    if e == "hook":
        return ("+3Hz" if is_ardi else "+4Hz"), "+10%"
    elif e == "shocked":
        return ("+5Hz" if is_ardi else "+6Hz"), "+12%"
    elif e == "excited":
        return ("+2Hz" if is_ardi else "+3Hz"), "+9%"
    elif e == "curious":
        return ("+1Hz" if is_ardi else "+2Hz"), "+6%"
    else:
        return ("+0Hz" if is_ardi else "+1Hz"), "+6%"

async def process_explainer_scenes(scenes_list, out_file, voice):
    temp_files = []
    try:
        tasks = []
        valid_parts = []
        for idx, item in enumerate(scenes_list):
            raw_text = item.get("text", "") if isinstance(item, dict) else str(item)
            energy = item.get("energy", "explain") if isinstance(item, dict) else "explain"
            pure_text = clean_speech_text(raw_text)
            if not pure_text:
                continue

            pitch, rate = get_prosody_by_energy(energy, voice)
            temp_part = f"{out_file}_scene_{idx}.mp3"
            temp_files.append(temp_part)
            valid_parts.append(temp_part)
            communicate = edge_tts.Communicate(pure_text, voice, rate=rate, pitch=pitch)
            tasks.append(communicate.save(temp_part))

        if tasks:
            await asyncio.gather(*tasks)

        with open(out_file, "wb") as fout:
            for part in valid_parts:
                if os.path.exists(part):
                    with open(part, "rb") as fin:
                        fout.write(fin.read())

        print("SUCCESS_EXPLAINER_VOICE")
    finally:
        for part in temp_files:
            try:
                if os.path.exists(part):
                    os.remove(part)
            except Exception:
                pass

async def process_single(text, out_file, voice):
    pure_text = clean_speech_text(text)
    pitch, rate = get_prosody_by_energy("curious", voice)
    communicate = edge_tts.Communicate(pure_text, voice, rate=rate, pitch=pitch)
    await communicate.save(out_file)
    print("SUCCESS_SINGLE")

async def main():
    if len(sys.argv) < 3:
        print("Usage: python edge_tts_runner.py <input_file> <output_mp3_file> [voice]")
        sys.exit(1)

    input_file = sys.argv[1]
    out_file = sys.argv[2]
    voice = sys.argv[3] if len(sys.argv) > 3 else "id-ID-ArdiNeural"

    with open(input_file, "r", encoding="utf-8") as f:
        content = f.read().strip()

    if content.startswith("[") or content.startswith("{"):
        try:
            parsed = json.loads(content)
            if isinstance(parsed, list):
                await process_explainer_scenes(parsed, out_file, voice)
                return
            elif isinstance(parsed, dict) and "scenes" in parsed:
                await process_explainer_scenes(parsed["scenes"], out_file, voice)
                return
        except Exception:
            pass

    await process_single(content, out_file, voice)

if __name__ == "__main__":
    asyncio.run(main())
