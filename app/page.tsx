"use client"

import { useState, useRef, useEffect, useCallback } from "react"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { Input } from "@/components/ui/input"
import { Card, CardContent } from "@/components/ui/card"
import {
  Play, Pause, RotateCcw, Download, Copy, Check,
  Smartphone, Monitor, Volume2, Wand2, Loader2,
  History, Trash2, Eye, EyeOff, Sparkles,
  BookOpen, ShieldCheck, KeyRound, Palette, AlertTriangle
} from "lucide-react"

const EDU_PRESETS = [
  {
    title: "🏔️ Asal Usul Wonogiri & Kisah Hutan Nglaroh",
    topic: "Asal usul nama Kabupaten Wonogiri dari kata Jawa Wana dan Giri, serta kisah perjuangan Pangeran Sambernyawa di hutan Nglaroh.",
    category: "Asal Usul Daerah"
  },
  {
    title: "🌾 Jalan Sawah yang Lampunya Mengikuti Langkahmu",
    topic: "Kisah misteri edukatif tentang jalanan sawah di desa yang lampunya tiba-tiba menyala mengikuti langkah kaki pejalan malam, dan fakta di baliknya.",
    category: "Konon Style"
  },
  {
    title: "💸 Apa Jadinya Kalau Bisa Lihat Gaji Semua Orang di Kantor?",
    topic: "Eksperimen sosial apa yang terjadi kalau tiba-tiba angka gaji semua orang di kantormu melayang di atas kepala mereka.",
    category: "Explainer Sosial"
  },
  {
    title: "🌊 Asal Usul Banyuwangi & Legenda Sri Tanjung",
    topic: "Kisah asal usul nama Banyuwangi di ujung timur Jawa tentang kesetiaan Dewi Sri Tanjung hingga air sungai berubah harum mewangi.",
    category: "Legenda Nusantara"
  },
  {
    title: "👑 Sumpah Palapa Gajah Mada & Kejayaan Majapahit",
    topic: "Kenapa Mahapatih Gajah Mada nekat bersumpah tidak makan buah palapa sebelum menyatukan seluruh Nusantara?",
    category: "Sejarah Nusantara"
  },
  {
    title: "🏯 Misteri Gunung Padang, Lebih Tua dari Piramida Mesir?",
    topic: "Fakta arkeologi Situs Megalitikum Gunung Padang di Cianjur yang membuat peneliti dunia tercengang.",
    category: "Fakta Sejarah"
  }
];

const AI_VISUAL_STYLES = [
  { id: 'konon_cartoon', label: '✏️ Kartun 2D + Latar 3D (@konon)', desc: 'Garis hitam tebal + pencahayaan dramatis' },
  { id: 'pixar_3d', label: '🎨 3D Pixar / Disney', desc: 'Animasi 3D cerah & ekspresif' },
  { id: 'office_hybrid', label: '🟡 Kartun Explainer Bulat', desc: 'Gaya The Office Explainer di ruangan 3D' },
  { id: 'ghibli_anime', label: '🍃 Anime Ghibli Nusantara', desc: 'Lukisan alam hijau hangat & nostalgik' }
];

type Scene = {
  scene_number: number;
  section_label?: string;
  text: string;
  camera_motion?: string;
  ai_image_prompt?: string;
  seed?: number;
  visual_keyword: string;
}

type ScriptResult = {
  youtube_title: string;
  youtube_description: string;
  youtube_tags: string;
  facebook_caption: string;
  full_script: string;
  character_profile?: {
    visual_anchor?: string;
    seed?: number;
  };
  scenes: Scene[];
}

type HistoryItem = {
  id: string;
  timestamp: string;
  title: string;
  topic: string;
  format: 'shorts' | 'long';
  visualStyle?: string;
  result: ScriptResult;
}

type SceneTimeRange = {
  start: number;
  end: number;
  text: string;
  motion: string;
}

const DEFAULT_MEDIA = "/api/image_proxy?mode=ai_image&ai_prompt=2D+stylized+cartoon+Indonesian+young+man+thick+black+outline+walking+in+night+rice+field+streetlamp&prompt=night+rice+field+streetlamp&seed=482910&orientation=portrait&scene=0";

// 1-2 kata per tampil persis @kononkatanyaya ("dan satu") & @theofficeexplainer ("penasaran")
function getActiveChunk(text: string, progress: number, wordsPerChunk: number = 2): string {
  if (!text) return "";
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length <= wordsPerChunk) return text;

  const chunks: string[] = [];
  for (let i = 0; i < words.length; i += wordsPerChunk) {
    chunks.push(words.slice(i, i + wordsPerChunk).join(" "));
  }

  const safeProgress = Math.min(0.999, Math.max(0, progress));
  const chunkIndex = Math.min(chunks.length - 1, Math.floor(safeProgress * chunks.length));
  return chunks[chunkIndex];
}

function getCameraTransform(motion: string, p: number): { scale: number; tx: number; ty: number } {
  const prog = Math.min(1, Math.max(0, p));
  switch (motion) {
    case 'zoom_out':
      return { scale: 1.18 - 0.16 * prog, tx: 0, ty: 0 };
    case 'pan_left':
      return { scale: 1.14, tx: 3.5 - 7.0 * prog, ty: 0 };
    case 'pan_right':
      return { scale: 1.14, tx: -3.5 + 7.0 * prog, ty: 0 };
    case 'dramatic_tilt':
      return { scale: 1.08 + 0.10 * prog, tx: -2.0 + 4.0 * prog, ty: 2.0 - 4.0 * prog };
    case 'zoom_in':
    default:
      return { scale: 1.02 + 0.16 * prog, tx: 0, ty: -1.0 * prog };
  }
}

export default function StudioPage() {
  const [format, setFormat] = useState<'shorts' | 'long'>('shorts');
  const [selectedVoice, setSelectedVoice] = useState<string>('gemini_puck');
  const [visualStyle, setVisualStyle] = useState<string>('konon_cartoon');
  const [topic, setTopic] = useState("");

  // Optional Free API Keys untuk 100% Pure AI Image tanpa limit 45s
  const [hfToken, setHfToken] = useState("");
  const [pollinationsKey, setPollinationsKey] = useState("");
  const [showKeyPanel, setShowKeyPanel] = useState(false);
  const [visualFallbackNotice, setVisualFallbackNotice] = useState(false);

  const [isGenerating, setIsGenerating] = useState(false);
  const [result, setResult] = useState<ScriptResult | null>(null);

  // Player Engine
  const [isPlaying, setIsPlaying] = useState(false);
  const [activeLayer, setActiveLayer] = useState<'A' | 'B'>('A');
  const [mediaLayerA, setMediaLayerA] = useState<string>(DEFAULT_MEDIA);
  const [mediaLayerB, setMediaLayerB] = useState<string>(DEFAULT_MEDIA);
  const [activeSceneIdx, setActiveSceneIdx] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [totalDuration, setTotalDuration] = useState(0);
  const [sceneRanges, setSceneRanges] = useState<SceneTimeRange[]>([]);
  const [currentLineText, setCurrentLineText] = useState("");
  const [showSubtitleOverlay, setShowSubtitleOverlay] = useState(true);

  // Audio State
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [audioLoading, setAudioLoading] = useState(false);
  const [ttsStatusNotice, setTtsStatusNotice] = useState<string>("🎙️ Gemini 2.5 Flash TTS & ElevenLabs Siap (Suara Storytelling Natural)");

  // Export State
  const [isRecording, setIsRecording] = useState(false);
  const [recordProgress, setRecordProgress] = useState(0);

  // History & Clipboard
  const [historyList, setHistoryList] = useState<HistoryItem[]>([]);
  const [showHistoryModal, setShowHistoryModal] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const particleCanvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    try {
      const saved = localStorage.getItem('baylog_konon_history');
      if (saved) setHistoryList(JSON.parse(saved));
      const savedHf = localStorage.getItem('baylog_hf_token');
      if (savedHf) setHfToken(savedHf);
      const savedPoll = localStorage.getItem('baylog_pollinations_key');
      if (savedPoll) setPollinationsKey(savedPoll);
    } catch (_) {}
  }, []);

  const saveApiKeys = (newHf: string, newPoll: string) => {
    setHfToken(newHf);
    setPollinationsKey(newPoll);
    try {
      localStorage.setItem('baylog_hf_token', newHf);
      localStorage.setItem('baylog_pollinations_key', newPoll);
    } catch (_) {}
  };

  // Partikel atmosferik halus
  useEffect(() => {
    const canvas = particleCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const particles = Array.from({ length: 20 }, () => ({
      x: Math.random() * canvas.width,
      y: Math.random() * canvas.height,
      r: 0.8 + Math.random() * 1.8,
      vx: (Math.random() - 0.5) * 0.3,
      vy: -0.2 - Math.random() * 0.4,
      alpha: 0.2 + Math.random() * 0.5
    }));

    let animId: number;
    const draw = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      particles.forEach((pt) => {
        pt.x += pt.vx;
        pt.y += pt.vy;
        if (pt.y < -5) { pt.y = canvas.height + 5; pt.x = Math.random() * canvas.width; }
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, pt.r, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(253, 224, 71, ${pt.alpha})`;
        ctx.fill();
      });
      animId = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(animId);
  }, [format]);

  const getMediaUrl = useCallback((scene: Scene, idx: number) => {
    const orientation = format === 'shorts' ? 'portrait' : 'landscape';
    const seed = scene.seed || result?.character_profile?.seed || (482910 + idx);
    const extraKeys = `${hfToken ? `&hf_token=${encodeURIComponent(hfToken)}` : ''}${pollinationsKey ? `&pollinations_key=${encodeURIComponent(pollinationsKey)}` : ''}`;
    const aiPrompt = scene.ai_image_prompt || scene.visual_keyword || "2D stylized cartoon Indonesian character";
    return `/api/image_proxy?mode=ai_image&ai_prompt=${encodeURIComponent(aiPrompt)}&prompt=${encodeURIComponent(scene.visual_keyword || '')}&seed=${seed}&orientation=${orientation}&scene=${idx}${extraKeys}`;
  }, [format, result, hfToken, pollinationsKey]);

  // 1. GENERATE NASKAH & PROMPT GAMBAR AI
  const handleGenerateScript = async () => {
    if (!topic.trim()) {
      alert("Silakan masukkan topik atau pilih salah satu preset!");
      return;
    }

    setIsGenerating(true);
    setVisualFallbackNotice(false);
    handleStopPlayback();

    try {
      const res = await fetch('/api/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ topic, format, visualStyle }),
      });

      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || "Gagal menyusun naskah.");
      }

      const data: ScriptResult = await res.json();
      setResult(data);

      const newHistoryItem: HistoryItem = {
        id: Date.now().toString(),
        timestamp: new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
        title: data.youtube_title || topic.slice(0, 40),
        topic,
        format,
        visualStyle,
        result: data,
      };
      const updatedHistory = [newHistoryItem, ...historyList].slice(0, 20);
      setHistoryList(updatedHistory);
      try {
        localStorage.setItem('baylog_konon_history', JSON.stringify(updatedHistory));
      } catch (_) {}

      setActiveSceneIdx(0);
      if (data.scenes && data.scenes.length > 0) {
        setCurrentLineText(data.scenes[0].text);
        const firstUrl = getMediaUrl(data.scenes[0], 0);
        setMediaLayerA(firstUrl);
        setMediaLayerB(firstUrl);
        setActiveLayer('A');

        // Cek header apakah gambar AI murni atau fallback karena belum ada HF_TOKEN
        fetch(firstUrl).then((r) => {
          if (r.headers.get('x-visual-source') === 'pexels_topic_fallback') {
            setVisualFallbackNotice(true);
          }
        }).catch(() => {});
      }

      await handleAutoGenerateAudio(data.full_script, data);
    } catch (error: any) {
      alert(error.message || "Terjadi kesalahan saat generate.");
    } finally {
      setIsGenerating(false);
    }
  };

  // 2. SINTESIS SUARA GEMINI 2.5 FLASH TTS / ELEVENLABS
  const handleAutoGenerateAudio = async (scriptText: string, scriptData?: ScriptResult) => {
    setAudioLoading(true);
    setTtsStatusNotice("🎙️ Memproduksi Voiceover Natural (Gemini 2.5 TTS / ElevenLabs)...");
    try {
      const ttsRes = await fetch('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: scriptText,
          scenes: scriptData?.scenes || result?.scenes || [],
          voice: selectedVoice,
          engine: selectedVoice.startsWith('eleven_') ? 'elevenlabs' : 'gemini'
        }),
      });

      if (!ttsRes.ok) throw new Error("Gagal menyintesis suara");

      const audioBlob = await ttsRes.blob();
      const url = URL.createObjectURL(audioBlob);
      setAudioUrl(url);

      const engineUsed = ttsRes.headers.get("X-TTS-Engine") || "Gemini-2.5-Flash-TTS";
      const voiceUsed = ttsRes.headers.get("X-TTS-Voice") || selectedVoice;
      setTtsStatusNotice(`✅ Suara Aktif: ${engineUsed} (${voiceUsed})`);

      const tempAudio = new Audio(url);
      tempAudio.onloadedmetadata = () => {
        const dur = tempAudio.duration || 55;
        setTotalDuration(dur);
        calculateSceneDurations(dur, scriptData || result);
        if (audioRef.current) {
          audioRef.current.src = url;
          audioRef.current.load();
        }
      };
    } catch (err) {
      setTtsStatusNotice("⚠️ Gagal memuat voiceover");
    } finally {
      setAudioLoading(false);
    }
  };

  const calculateSceneDurations = (totalDur: number, scriptData?: ScriptResult | null) => {
    const scList = scriptData?.scenes;
    if (!scList || scList.length === 0) return;

    const wordCounts = scList.map(s => s.text.trim().split(/\s+/).length);
    const totalWords = wordCounts.reduce((a, b) => a + b, 0);

    let accumTime = 0;
    const ranges: SceneTimeRange[] = [];

    scList.forEach((s, idx) => {
      const fraction = totalWords > 0 ? wordCounts[idx] / totalWords : 1 / scList.length;
      const sceneDur = fraction * totalDur;
      const start = accumTime;
      const end = idx === scList.length - 1 ? totalDur : accumTime + sceneDur;
      accumTime = end;
      ranges.push({
        start,
        end,
        text: s.text,
        motion: s.camera_motion || (idx % 2 === 0 ? 'zoom_in' : 'pan_left')
      });
    });

    setSceneRanges(ranges);
  };

  const triggerSceneTransition = useCallback((newIdx: number) => {
    setActiveSceneIdx(newIdx);
    if (!result?.scenes[newIdx]) return;
    setCurrentLineText(result.scenes[newIdx].text);
    const nextUrl = getMediaUrl(result.scenes[newIdx], newIdx);
    if (activeLayer === 'A') {
      setMediaLayerB(nextUrl);
      setActiveLayer('B');
    } else {
      setMediaLayerA(nextUrl);
      setActiveLayer('A');
    }
  }, [activeLayer, getMediaUrl, result]);

  useEffect(() => {
    let animId: number;
    const syncTime = () => {
      if (audioRef.current && !audioRef.current.paused) {
        const cur = audioRef.current.currentTime;
        setCurrentTime(cur);
        if (sceneRanges.length > 0) {
          const foundIdx = sceneRanges.findIndex(r => cur >= r.start && cur < r.end);
          if (foundIdx !== -1 && foundIdx !== activeSceneIdx) {
            triggerSceneTransition(foundIdx);
          }
        }
      }
      if (isPlaying) animId = requestAnimationFrame(syncTime);
    };
    if (isPlaying) animId = requestAnimationFrame(syncTime);
    return () => cancelAnimationFrame(animId);
  }, [isPlaying, sceneRanges, activeSceneIdx, triggerSceneTransition]);

  const togglePlay = () => {
    if (!result) return;
    if (isPlaying) {
      setIsPlaying(false);
      audioRef.current?.pause();
    } else {
      setIsPlaying(true);
      if (audioRef.current && audioUrl) audioRef.current.play().catch(() => {});
    }
  };

  const handleStopPlayback = () => {
    setIsPlaying(false);
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }
  };

  const handleRestart = () => {
    handleStopPlayback();
    setCurrentTime(0);
    setActiveSceneIdx(0);
    if (result && result.scenes.length > 0) {
      setCurrentLineText(result.scenes[0].text);
      const initialUrl = getMediaUrl(result.scenes[0], 0);
      setMediaLayerA(initialUrl);
      setMediaLayerB(initialUrl);
      setActiveLayer('A');
    }
  };

  // EXPORT MP4 DENGAN GAMBAR AI + KAMERA 2.5D + SUBTITLE 1-2 KATA OUTLINE
  const handleExportVideo = async () => {
    if (!result) return;
    setIsRecording(true);
    setRecordProgress(1);
    handleRestart();

    const canvas = document.createElement("canvas");
    const isPortrait = format === 'shorts';
    canvas.width = isPortrait ? 720 : 1280;
    canvas.height = isPortrait ? 1280 : 720;
    const ctx = canvas.getContext("2d");
    if (!ctx) { setIsRecording(false); return; }

    const preloadedImages: (HTMLImageElement | null)[] = await Promise.all(
      result.scenes.map((sc, idx) =>
        new Promise<HTMLImageElement | null>((resolve) => {
          const img = new Image();
          img.crossOrigin = 'anonymous';
          img.onload = () => resolve(img);
          img.onerror = () => resolve(null);
          img.src = getMediaUrl(sc, idx);
        })
      )
    );

    const canvasStream = canvas.captureStream(30);
    let combinedStream = canvasStream;
    if (audioRef.current && audioUrl) {
      try {
        const audioContext = new (window.AudioContext || (window as any).webkitAudioContext)();
        const sourceNode = audioContext.createMediaElementSource(audioRef.current);
        const destNode = audioContext.createMediaStreamDestination();
        sourceNode.connect(destNode);
        sourceNode.connect(audioContext.destination);
        combinedStream = new MediaStream([...canvasStream.getVideoTracks(), ...destNode.stream.getAudioTracks()]);
      } catch (_) {}
    }

    const mimeType = MediaRecorder.isTypeSupported('video/mp4; codecs="avc1.42E01E, mp4a.40.2"')
      ? 'video/mp4; codecs="avc1.42E01E, mp4a.40.2"'
      : 'video/webm';

    const recorder = new MediaRecorder(combinedStream, { mimeType });
    const chunks: Blob[] = [];
    recorder.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data); };
    recorder.onstop = () => {
      const blob = new Blob(chunks, { type: mimeType });
      const dlUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = dlUrl;
      a.download = `AI_Story_Shorts_${Date.now()}.mp4`;
      a.click();
      setIsRecording(false);
      setRecordProgress(0);
      handleStopPlayback();
    };

    recorder.start();
    if (audioRef.current) {
      audioRef.current.currentTime = 0;
      await audioRef.current.play();
      setIsPlaying(true);
    }

    const dur = totalDuration || 55;
    const startTime = Date.now();
    let active = true;

    const renderLoop = () => {
      if (!active) return;
      const elapsed = (Date.now() - startTime) / 1000;
      const progress = Math.min(1, elapsed / dur);
      setRecordProgress(Math.floor(progress * 100));

      ctx.fillStyle = "#030712";
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      let scIdx = 0;
      if (sceneRanges.length > 0) {
        const found = sceneRanges.findIndex(r => elapsed >= r.start && elapsed < r.end);
        scIdx = found !== -1 ? found : sceneRanges.length - 1;
      }

      const rng = sceneRanges[scIdx];
      const scProg = rng && rng.end > rng.start
        ? Math.min(1, Math.max(0, (elapsed - rng.start) / (rng.end - rng.start)))
        : 0;

      const img = preloadedImages[scIdx];
      if (img) {
        const motion = result.scenes[scIdx]?.camera_motion || (scIdx % 2 === 0 ? 'zoom_in' : 'pan_left');
        const { scale, tx, ty } = getCameraTransform(motion, scProg);
        ctx.save();
        ctx.translate(canvas.width / 2 + (tx / 100) * canvas.width, canvas.height / 2 + (ty / 100) * canvas.height);
        ctx.scale(scale, scale);
        const imgRatio = img.width / img.height;
        const canvasRatio = canvas.width / canvas.height;
        const drawW = imgRatio > canvasRatio ? canvas.height * imgRatio : canvas.width;
        const drawH = imgRatio > canvasRatio ? canvas.height : canvas.width / imgRatio;
        ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
        ctx.restore();
      }

      const lineText = result.scenes[scIdx]?.text || "";
      if (showSubtitleOverlay && lineText) {
        const chunk = getActiveChunk(lineText, scProg, 2);
        ctx.save();
        ctx.font = "900 34px 'Plus Jakarta Sans', system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.lineJoin = "round";
        ctx.lineWidth = 8;
        ctx.strokeStyle = "rgba(0,0,0,0.95)";
        ctx.strokeText(chunk, canvas.width / 2, canvas.height * 0.78);
        ctx.fillStyle = "#ffffff";
        ctx.fillText(chunk, canvas.width / 2, canvas.height * 0.78);
        ctx.restore();
      }

      if (progress < 1) {
        requestAnimationFrame(renderLoop);
      } else {
        active = false;
        recorder.stop();
      }
    };
    renderLoop();
  };

  const handleLoadFromHistory = (item: HistoryItem) => {
    setResult(item.result);
    setFormat(item.format);
    setTopic(item.topic);
    if (item.visualStyle) setVisualStyle(item.visualStyle);
    setShowHistoryModal(false);
    handleStopPlayback();
    setActiveSceneIdx(0);
    if (item.result.scenes?.[0]) {
      setCurrentLineText(item.result.scenes[0].text);
      const url = getMediaUrl(item.result.scenes[0], 0);
      setMediaLayerA(url);
      setMediaLayerB(url);
      setActiveLayer('A');
    }
    handleAutoGenerateAudio(item.result.full_script, item.result);
  };

  const handleDeleteHistory = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const filtered = historyList.filter(h => h.id !== id);
    setHistoryList(filtered);
    localStorage.setItem('baylog_konon_history', JSON.stringify(filtered));
  };

  const handleUpdateSceneText = (index: number, newText: string) => {
    if (!result) return;
    const updated = [...result.scenes];
    updated[index].text = newText;
    setResult({ ...result, scenes: updated, full_script: updated.map(s => s.text).join(" ") });
    if (activeSceneIdx === index) setCurrentLineText(newText);
  };

  const handleUpdateScenePrompt = (index: number, newPrompt: string) => {
    if (!result) return;
    const updated = [...result.scenes];
    updated[index].ai_image_prompt = newPrompt;
    setResult({ ...result, scenes: updated });
    if (activeSceneIdx === index) {
      const url = getMediaUrl(updated[index], index);
      setMediaLayerA(url);
      setMediaLayerB(url);
    }
  };

  const copyToClipboard = (text: string, key: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  const curRange = sceneRanges[activeSceneIdx];
  let liveSceneProgress = 0;
  if (curRange && curRange.end > curRange.start) {
    liveSceneProgress = Math.min(1, Math.max(0, (currentTime - curRange.start) / (curRange.end - curRange.start)));
  }
  const activeMotion = result?.scenes[activeSceneIdx]?.camera_motion || (activeSceneIdx % 2 === 0 ? 'zoom_in' : 'pan_left');
  const camTransform = isPlaying ? getCameraTransform(activeMotion, liveSceneProgress) : { scale: 1.03, tx: 0, ty: 0 };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col font-sans selection:bg-amber-500 selection:text-black">

      {/* HEADER */}
      <header className="border-b border-slate-800 bg-slate-950/90 backdrop-blur sticky top-0 z-40 px-6 py-3 flex items-center justify-between flex-wrap gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-amber-500 via-orange-500 to-emerald-500 flex items-center justify-center shadow-lg shadow-amber-500/20">
            <BookOpen className="w-5 h-5 text-white" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="font-extrabold text-base tracking-tight text-white">AI Story & Edukasi Studio</h1>
              <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 font-bold uppercase tracking-wider flex items-center gap-1">
                <ShieldCheck className="w-3 h-3" />
                100% AI Visual + Gemini TTS
              </span>
            </div>
            <p className="text-xs text-slate-400">Gaya @kononkatanyaya & @theofficeexplainer (Voice Natural + Gambar AI Nyambung)</p>
          </div>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setShowKeyPanel(!showKeyPanel)}
            className={`border-slate-800 text-xs flex items-center gap-1.5 h-8 font-semibold ${
              hfToken || pollinationsKey ? 'bg-emerald-950/40 text-emerald-300 border-emerald-700/50' : 'bg-amber-950/40 text-amber-300 border-amber-600/50'
            }`}
          >
            <KeyRound className="w-3.5 h-3.5" />
            {hfToken || pollinationsKey ? 'AI Gambar Key Aktif ✓' : 'Pasang HF_TOKEN Gratis'}
          </Button>

          <Button
            variant="outline"
            size="sm"
            onClick={() => setShowHistoryModal(true)}
            className="border-slate-800 bg-slate-900 hover:bg-slate-800 text-slate-200 text-xs flex items-center gap-1.5 h-8 font-semibold"
          >
            <History className="w-3.5 h-3.5 text-amber-400" />
            Riwayat ({historyList.length})
          </Button>

          <div className="bg-slate-900 p-1 rounded-xl border border-slate-800 flex items-center">
            <button
              onClick={() => setFormat('shorts')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                format === 'shorts' ? 'bg-amber-400 text-black shadow font-bold' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Smartphone className="w-3.5 h-3.5" />
              Shorts (9:16)
            </button>
            <button
              onClick={() => setFormat('long')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                format === 'long' ? 'bg-amber-400 text-black shadow font-bold' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Monitor className="w-3.5 h-3.5" />
              YouTube (16:9)
            </button>
          </div>

          {/* PILIHAN SUARA NATURAL: GEMINI 2.5 FLASH TTS & ELEVENLABS */}
          <div className="bg-slate-900 px-3 py-1.5 rounded-xl border border-slate-800 flex items-center gap-2 text-xs">
            <Volume2 className="w-4 h-4 text-amber-400" />
            <select
              value={selectedVoice}
              onChange={(e) => setSelectedVoice(e.target.value)}
              className="bg-transparent text-slate-200 font-medium focus:outline-none cursor-pointer"
            >
              <option value="gemini_puck" className="bg-slate-900">✨ Gemini TTS: Puck (Santai Shorts)</option>
              <option value="gemini_charon" className="bg-slate-900">✨ Gemini TTS: Charon (Misteri/Konon)</option>
              <option value="gemini_kore" className="bg-slate-900">✨ Gemini TTS: Kore (Edukasi Cewek)</option>
              <option value="eleven_roger" className="bg-slate-900">🎙️ ElevenLabs: Roger (Casual)</option>
              <option value="eleven_charlie" className="bg-slate-900">🎙️ ElevenLabs: Charlie (Energik)</option>
            </select>
          </div>
        </div>
      </header>

      {/* PANEL HF_TOKEN GRATIS */}
      {showKeyPanel && (
        <div className="bg-slate-900 border-b border-amber-500/30 px-6 py-4">
          <div className="max-w-7xl mx-auto flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
            <div className="text-xs text-slate-300 max-w-xl">
              <strong className="text-amber-400">Wajib agar 8/8 Gambar 100% AI (Bukan Foto Fallback):</strong>
              <p className="mt-1 text-slate-400">
                Pollinations gratis tanpa key sekarang membatasi 1 gambar per 45 detik/IP. Buat token <strong>GRATIS</strong> di <strong>huggingface.co/settings/tokens</strong> (Read), lalu tempel di sini agar model <strong>FLUX.1-schnell</strong> menggambar semua adegan kartun AI dalam 3 detik!
              </p>
            </div>
            <div className="flex flex-col sm:flex-row items-center gap-2 w-full md:w-auto">
              <Input
                type="password"
                placeholder="Paste HF_TOKEN gratis (hf_...)"
                value={hfToken}
                onChange={(e) => saveApiKeys(e.target.value, pollinationsKey)}
                className="h-8 text-xs bg-slate-950 border-slate-700 w-full sm:w-60"
              />
              <Button size="sm" onClick={() => setShowKeyPanel(false)} className="h-8 text-xs bg-amber-400 text-black font-bold">
                Simpan
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* WORKSPACE */}
      <main className="flex-1 max-w-7xl w-full mx-auto p-4 md:p-6 grid grid-cols-1 lg:grid-cols-12 gap-6">

        {/* KOLOM KIRI */}
        <div className="lg:col-span-5 flex flex-col gap-5">
          <Card className="bg-slate-900/80 border-slate-800 shadow-xl">
            <CardContent className="p-5 flex flex-col gap-4">

              <div>
                <label className="text-xs font-bold uppercase tracking-wider text-amber-400 mb-1.5 block flex items-center gap-1.5">
                  <BookOpen className="w-4 h-4 text-amber-400" />
                  Topik Edukasi / Asal Usul / Cerita Konon
                </label>
                <Textarea
                  placeholder="Contoh: Asal usul Wonogiri, atau Jalan sawah yang lampunya mengikuti langkahmu..."
                  value={topic}
                  onChange={(e) => setTopic(e.target.value)}
                  className="bg-slate-950 border-slate-800 text-white placeholder:text-slate-500 focus:border-amber-400 min-h-[90px] text-sm resize-none rounded-xl"
                />
              </div>

              {/* GAYA GAMBAR AI */}
              <div>
                <span className="text-xs font-semibold text-slate-300 mb-2 flex items-center gap-1.5">
                  <Palette className="w-3.5 h-3.5 text-amber-400" />
                  Gaya Gambar AI (100% Generate AI):
                </span>
                <div className="grid grid-cols-1 gap-2">
                  {AI_VISUAL_STYLES.map((st) => (
                    <button
                      key={st.id}
                      onClick={() => setVisualStyle(st.id)}
                      className={`p-2.5 rounded-xl border text-left transition flex items-center justify-between ${
                        visualStyle === st.id
                          ? 'border-amber-400 bg-amber-400/15 text-white'
                          : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <span className="text-xs font-bold">{st.label}</span>
                      <span className="text-[10px] text-slate-400">{st.desc}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="bg-slate-950 p-3 rounded-xl border border-emerald-900/40 flex items-center gap-2.5">
                <Sparkles className="w-4 h-4 text-emerald-400 shrink-0" />
                <span className="text-xs text-emerald-200 font-medium">{ttsStatusNotice}</span>
              </div>

              {/* PRESET */}
              <div>
                <span className="text-xs font-semibold text-slate-400 mb-2 block">
                  Pilih Contoh Topik Populer:
                </span>
                <div className="grid grid-cols-1 gap-2 max-h-[190px] overflow-y-auto pr-1">
                  {EDU_PRESETS.map((p, idx) => (
                    <button
                      key={idx}
                      onClick={() => setTopic(p.topic)}
                      className={`text-left p-2.5 rounded-xl border text-xs transition flex flex-col gap-1 ${
                        topic === p.topic
                          ? 'border-amber-400 bg-amber-400/10 text-white'
                          : 'border-slate-800 bg-slate-950/60 hover:bg-slate-800/80 text-slate-300'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-white">{p.title}</span>
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-amber-300 font-mono shrink-0">
                          {p.category}
                        </span>
                      </div>
                      <span className="text-[11px] text-slate-400 line-clamp-1">{p.topic}</span>
                    </button>
                  ))}
                </div>
              </div>

              <Button
                onClick={handleGenerateScript}
                disabled={isGenerating || audioLoading}
                className="w-full h-12 bg-gradient-to-r from-yellow-400 via-amber-500 to-orange-500 hover:from-yellow-300 hover:to-orange-400 text-black font-extrabold rounded-xl shadow-lg shadow-amber-500/20 text-sm flex items-center justify-center gap-2"
              >
                {isGenerating ? (
                  <>
                    <Loader2 className="w-5 h-5 animate-spin" />
                    Merangkai Cerita & Prompt AI...
                  </>
                ) : audioLoading ? (
                  <>
                    <Loader2 className="w-5 h-5 animate-spin" />
                    Menyintesis Suara Gemini TTS...
                  </>
                ) : (
                  <>
                    <Wand2 className="w-5 h-5" />
                    ⚡ Buat Video AI Edukasi
                  </>
                )}
              </Button>

            </CardContent>
          </Card>
        </div>

        {/* KOLOM KANAN: PLAYER 100% GAMBAR AI + ANIMASI KAMERA */}
        <div className="lg:col-span-7 flex flex-col gap-5">

          <Card className="bg-slate-900/80 border-slate-800 shadow-xl overflow-hidden">
            <CardContent className="p-5 flex flex-col items-center">

              {visualFallbackNotice && !hfToken && !pollinationsKey && (
                <div
                  onClick={() => setShowKeyPanel(true)}
                  className="w-full max-w-[540px] mb-3 p-2.5 rounded-xl bg-amber-950/60 border border-amber-500/50 text-[11px] text-amber-200 flex items-center gap-2 cursor-pointer hover:bg-amber-900/50"
                >
                  <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                  <span>
                    Server Pollinations gratis sedang kena limit IP 45 detik, jadi sebagian gambar pakai fallback foto. <strong>Klik di sini untuk pasang HF_TOKEN gratis</strong> agar 8/8 gambar 100% Kartun AI!
                  </span>
                </div>
              )}

              {/* PLAYER AREA */}
              <div
                className={`relative bg-black rounded-2xl overflow-hidden border border-slate-800 shadow-2xl flex items-center justify-center transition-all ${
                  format === 'shorts' ? 'w-[280px] h-[498px]' : 'w-full max-w-[540px] h-[304px]'
                }`}
              >
                <img
                  src={mediaLayerA || DEFAULT_MEDIA}
                  alt="AI Scene A"
                  className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-700 ${
                    activeLayer === 'A' ? 'opacity-100 z-10' : 'opacity-0 z-0'
                  }`}
                  style={
                    activeLayer === 'A'
                      ? { transform: `scale(${camTransform.scale}) translate(${camTransform.tx}%, ${camTransform.ty}%)` }
                      : undefined
                  }
                />
                <img
                  src={mediaLayerB || DEFAULT_MEDIA}
                  alt="AI Scene B"
                  className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-700 ${
                    activeLayer === 'B' ? 'opacity-100 z-10' : 'opacity-0 z-0'
                  }`}
                  style={
                    activeLayer === 'B'
                      ? { transform: `scale(${camTransform.scale}) translate(${camTransform.tx}%, ${camTransform.ty}%)` }
                      : undefined
                  }
                />

                <canvas
                  ref={particleCanvasRef}
                  width={format === 'shorts' ? 280 : 540}
                  height={format === 'shorts' ? 498 : 304}
                  className="absolute inset-0 w-full h-full pointer-events-none z-20"
                />

                <div className="absolute inset-0 bg-radial-gradient from-transparent via-transparent to-black/45 pointer-events-none z-20" />

                {/* SUBTITLE 1-2 KATA OUTLINE HITAM (PERSIS @kononkatanyaya "dan satu") */}
                {showSubtitleOverlay && (
                  <div className="absolute inset-x-4 bottom-20 flex items-center justify-center pointer-events-none z-30 select-none">
                    {currentLineText ? (
                      <p
                        className="text-center font-black text-white text-[18px] md:text-[20px] tracking-tight leading-none drop-shadow-[0_3px_4px_rgba(0,0,0,0.95)]"
                        style={{
                          fontFamily: '"Plus Jakarta Sans", system-ui, sans-serif',
                          WebkitTextStroke: '1.2px rgba(0, 0, 0, 0.95)'
                        }}
                      >
                        {getActiveChunk(currentLineText, liveSceneProgress, 2)}
                      </p>
                    ) : (
                      result && (
                        <div className="text-slate-300 text-xs font-bold">
                          Klik Putar
                        </div>
                      )
                    )}
                  </div>
                )}

                {result && result.scenes && (
                  <div className="absolute top-3 left-3 bg-black/60 backdrop-blur text-[10px] font-mono px-2 py-0.5 rounded text-amber-300 border border-amber-500/30 z-30">
                    Scene {activeSceneIdx + 1}/{result.scenes.length} • {activeMotion}
                  </div>
                )}

                <audio
                  ref={audioRef}
                  onEnded={handleStopPlayback}
                  crossOrigin="anonymous"
                />
              </div>

              {/* CONTROLS */}
              <div className="w-full max-w-[540px] mt-4 flex items-center justify-between gap-3 bg-slate-950 p-3 rounded-xl border border-slate-800">
                <div className="flex items-center gap-2">
                  <Button
                    onClick={() => {
                      if (!audioUrl && result) {
                        handleAutoGenerateAudio(result.full_script, result);
                      } else {
                        togglePlay();
                      }
                    }}
                    disabled={!result || audioLoading}
                    size="sm"
                    className="bg-amber-400 hover:bg-amber-300 text-black rounded-lg px-4 h-9 font-extrabold flex items-center gap-1.5 shadow-lg shadow-amber-500/20"
                  >
                    {audioLoading ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        Menyiapkan Suara...
                      </>
                    ) : isPlaying ? (
                      <>
                        <Pause className="w-4 h-4" />
                        Pause
                      </>
                    ) : (
                      <>
                        <Play className="w-4 h-4 fill-black" />
                        Putar Video
                      </>
                    )}
                  </Button>
                  <Button
                    onClick={handleRestart}
                    disabled={!result}
                    variant="outline"
                    size="sm"
                    className="border-slate-800 hover:bg-slate-800 text-slate-300 h-9"
                  >
                    <RotateCcw className="w-4 h-4" />
                  </Button>
                </div>

                <button
                  onClick={() => setShowSubtitleOverlay(!showSubtitleOverlay)}
                  className={`h-9 px-2.5 rounded-lg border text-xs font-semibold flex items-center gap-1 transition ${
                    showSubtitleOverlay
                      ? 'border-amber-400 bg-amber-400/20 text-amber-200'
                      : 'border-slate-800 bg-slate-900 text-slate-400'
                  }`}
                >
                  {showSubtitleOverlay ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                  Subtitle
                </button>

                <Button
                  onClick={handleExportVideo}
                  disabled={!result || isRecording}
                  size="sm"
                  className="bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg px-3.5 h-9 font-bold flex items-center gap-1.5 shadow-lg shadow-emerald-600/20"
                >
                  {isRecording ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Export {recordProgress}%
                    </>
                  ) : (
                    <>
                      <Download className="w-4 h-4" />
                      Export MP4
                    </>
                  )}
                </Button>
              </div>

            </CardContent>
          </Card>

          {/* EDITOR ADEGAN */}
          {result && (
            <Card className="bg-slate-900/80 border-slate-800 shadow-xl">
              <CardContent className="p-5 flex flex-col gap-4">

                <div className="space-y-3 max-h-[380px] overflow-y-auto pr-1">
                  {result.scenes.map((sc, idx) => (
                    <div
                      key={idx}
                      className={`p-3 rounded-xl border transition flex flex-col gap-2 ${
                        activeSceneIdx === idx
                          ? 'border-amber-400 bg-amber-950/20'
                          : 'border-slate-800 bg-slate-950'
                      }`}
                    >
                      <div className="flex items-center justify-between flex-wrap gap-2">
                        <span className="text-[11px] font-mono text-amber-400 font-bold">
                          [Adegan {idx + 1}] {sc.section_label && `• ${sc.section_label}`}
                        </span>
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-950 text-emerald-300 font-mono">
                          {sc.camera_motion || 'zoom_in'}
                        </span>
                      </div>

                      <Input
                        value={sc.text}
                        onChange={(e) => handleUpdateSceneText(idx, e.target.value)}
                        className="h-9 text-xs bg-slate-900 border-slate-800 text-white focus:border-amber-400 font-medium"
                      />

                      <div className="flex items-center gap-2">
                        <span className="text-[10px] text-slate-400 shrink-0">Prompt AI:</span>
                        <Input
                          value={sc.ai_image_prompt || sc.visual_keyword}
                          onChange={(e) => handleUpdateScenePrompt(idx, e.target.value)}
                          className="h-6 text-[10px] bg-slate-900 border-slate-800 text-slate-300 font-mono"
                        />
                      </div>
                    </div>
                  ))}
                </div>

                {/* METADATA */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 border-t border-slate-800">
                  <div className="flex flex-col gap-1">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] uppercase font-bold text-slate-400">Judul YouTube</span>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => copyToClipboard(result.youtube_title, 'yt_title')}
                        className="h-6 text-[10px] text-slate-300 hover:text-white"
                      >
                        {copiedKey === 'yt_title' ? <Check className="w-3 h-3 text-emerald-400 mr-1" /> : <Copy className="w-3 h-3 mr-1" />}
                        Salin
                      </Button>
                    </div>
                    <p className="text-xs text-white font-semibold truncate bg-slate-950 p-2 rounded-lg border border-slate-800">
                      {result.youtube_title}
                    </p>
                  </div>

                  <div className="flex flex-col gap-1">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] uppercase font-bold text-slate-400">Tags / Hashtags</span>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => copyToClipboard(result.youtube_tags, 'tags')}
                        className="h-6 text-[10px] text-slate-300 hover:text-white"
                      >
                        {copiedKey === 'tags' ? <Check className="w-3 h-3 text-emerald-400 mr-1" /> : <Copy className="w-3 h-3 mr-1" />}
                        Salin
                      </Button>
                    </div>
                    <p className="text-xs text-slate-400 font-mono truncate bg-slate-950 p-2 rounded-lg border border-slate-800">
                      {result.youtube_tags}
                    </p>
                  </div>
                </div>

              </CardContent>
            </Card>
          )}

        </div>

      </main>

      {/* MODAL RIWAYAT */}
      {showHistoryModal && (
        <div className="fixed inset-0 bg-black/75 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-xl max-h-[80vh] flex flex-col shadow-2xl overflow-hidden">
            <div className="p-4 border-b border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <History className="w-4 h-4 text-amber-400" />
                <h3 className="font-bold text-sm text-white">Riwayat Video AI</h3>
              </div>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setShowHistoryModal(false)}
                className="h-7 text-xs text-slate-400 hover:text-white"
              >
                Tutup
              </Button>
            </div>

            <div className="p-4 overflow-y-auto space-y-2 flex-1">
              {historyList.length === 0 ? (
                <div className="text-center py-8 text-xs text-slate-500">
                  Belum ada riwayat tersimpan.
                </div>
              ) : (
                historyList.map((item) => (
                  <div
                    key={item.id}
                    onClick={() => handleLoadFromHistory(item)}
                    className="p-3 rounded-xl border border-slate-800 bg-slate-950 hover:bg-slate-800/60 transition cursor-pointer flex items-center justify-between gap-3 group"
                  >
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 mb-1">
                        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-amber-950 text-amber-300 border border-amber-800">
                          {item.format.toUpperCase()}
                        </span>
                        <span className="text-[10px] text-slate-500">{item.timestamp}</span>
                      </div>
                      <h4 className="font-bold text-xs text-white truncate">{item.title}</h4>
                      <p className="text-[11px] text-slate-400 truncate mt-0.5">{item.topic}</p>
                    </div>

                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleLoadFromHistory(item);
                        }}
                        className="h-7 text-[11px] bg-amber-400 hover:bg-amber-300 text-black font-bold flex items-center gap-1 px-2.5 rounded-lg shrink-0"
                      >
                        <Play className="w-3 h-3 fill-black" />
                        Buka
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={(e) => handleDeleteHistory(item.id, e)}
                        className="h-7 w-7 p-0 text-slate-500 hover:text-red-400"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </Button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

    </div>
  )
}
