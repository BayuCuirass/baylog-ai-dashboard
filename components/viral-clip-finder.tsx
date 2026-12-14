"use client";

import { useRef, useState } from "react";
import { cutVideoClips, CutResult } from "@/lib/ffmpeg-cutter";

// ─── Types ───────────────────────────────────────────────────────────────────

interface ClipMoment {
  timestamp: string; // "mm:ss - mm:ss", asli dari hasil nonton video, bukan tebakan
  title: string;
  viralScore: number;
  category: "reaction" | "highlight" | "funny" | "emotional" | "educational" | "plot-twist";
  why: string;
  capcutEdits: string[];
  caption: string; // caption siap posting, ga alay
  hashtags: string[];
}

interface AnalysisResult {
  overallStrategy: string;
  moments: ClipMoment[];
}

// ─── Constants ────────────────────────────────────────────────────────────────

const CATEGORY_CONFIG: Record<ClipMoment["category"], { label: string; color: string; emoji: string }> = {
  reaction:     { label: "Reaction",     color: "#FF6B6B", emoji: "😱" },
  highlight:    { label: "Highlight",    color: "#FFD93D", emoji: "⚡" },
  funny:        { label: "Lucu/Absurd",  color: "#6BCB77", emoji: "😂" },
  emotional:    { label: "Emosional",    color: "#4D96FF", emoji: "🥹" },
  educational:  { label: "Info Penting", color: "#C77DFF", emoji: "🧠" },
  "plot-twist": { label: "Plot Twist",   color: "#FF9F1C", emoji: "🤯" },
};

// ─── Helpers ──────────────────────────────────────────────────────────────────

function formatDuration(totalSeconds: number): string {
  if (!totalSeconds || isNaN(totalSeconds)) return "-";
  const m = Math.floor(totalSeconds / 60);
  const s = Math.floor(totalSeconds % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

// ─── Sub Components ───────────────────────────────────────────────────────────

function ScoreBar({ score }: { score: number }) {
  const color = score >= 90 ? "#FF6B6B" : score >= 75 ? "#FFD93D" : "#6BCB77";
  return (
    <div className="flex items-center gap-2">
      <div className="flex-1 h-2 bg-white/10 rounded-full overflow-hidden">
        <div
          className="h-full rounded-full transition-all duration-1000"
          style={{ width: `${score}%`, backgroundColor: color }}
        />
      </div>
      <span className="text-sm font-bold tabular-nums" style={{ color }}>{score}</span>
    </div>
  );
}

function ClipCard({
  moment,
  index,
  cutResult,
  onDownload,
}: {
  moment: ClipMoment;
  index: number;
  cutResult?: CutResult;
  onDownload: (clip: CutResult, index: number) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const cat = CATEGORY_CONFIG[moment.category];

  return (
    <div
      className="rounded-2xl border overflow-hidden transition-all duration-300"
      style={{
        borderColor: `${cat.color}30`,
        background: `linear-gradient(135deg, rgba(255,255,255,0.04) 0%, rgba(255,255,255,0.01) 100%)`,
      }}
    >
      <div className="p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div
              className="w-10 h-10 rounded-xl flex items-center justify-center text-lg font-black shrink-0"
              style={{ backgroundColor: `${cat.color}20`, color: cat.color }}
            >
              #{index + 1}
            </div>
            <div>
              <div className="flex items-center gap-2 mb-1">
                <span className="text-xs px-2 py-0.5 rounded-full font-medium" style={{ backgroundColor: `${cat.color}20`, color: cat.color }}>
                  {cat.emoji} {cat.label}
                </span>
                <span className="text-xs text-white/40 font-mono">{moment.timestamp}</span>
              </div>
              <h3 className="font-bold text-white text-sm leading-tight">{moment.title}</h3>
            </div>
          </div>
        </div>

        <div className="mt-3">
          <div className="flex justify-between text-xs text-white/50 mb-1">
            <span>Prioritas Cut</span>
            <span>{moment.viralScore}/100</span>
          </div>
          <ScoreBar score={moment.viralScore} />
        </div>

        <p className="mt-3 text-sm text-white/70 leading-relaxed">{moment.why}</p>

        {/* Preview hasil potongan asli */}
        {cutResult && (
          <div className="mt-4 rounded-xl border border-white/10 bg-black/40 p-3 flex items-center gap-3">
            {cutResult.ok ? (
              <>
                <video src={cutResult.url} className="w-24 h-16 object-cover rounded-lg border border-white/10" muted controls />
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-bold text-white/80">Clip siap dipakai</p>
                  <p className="text-[11px] text-white/40 truncate">{moment.timestamp}</p>
                </div>
                <button
                  onClick={() => onDownload(cutResult, index)}
                  className="text-xs font-bold px-3 py-2 rounded-lg bg-white/10 hover:bg-white/20 text-white transition-colors shrink-0"
                >
                  ⬇ Download
                </button>
              </>
            ) : (
              <p className="text-xs text-red-400">Gagal motong: {cutResult.error}</p>
            )}
          </div>
        )}

        <div className="mt-4 rounded-xl p-3 border border-white/10 bg-white/[0.03]">
          <p className="text-[11px] font-semibold text-white/40 uppercase tracking-wider mb-1">Caption Siap Posting</p>
          <p className="text-sm text-white/80">{moment.caption}</p>
        </div>
      </div>

      <button
        onClick={() => setExpanded(!expanded)}
        className="w-full px-4 py-3 flex items-center justify-between text-sm font-medium transition-colors border-t"
        style={{ borderColor: `${cat.color}20`, color: cat.color, backgroundColor: `${cat.color}08` }}
      >
        <span>🎬 Tutorial CapCut</span>
        <span className="text-lg">{expanded ? "↑" : "↓"}</span>
      </button>

      {expanded && (
        <div className="px-4 pb-4 pt-3 space-y-3">
          <div className="space-y-2">
            {moment.capcutEdits.map((edit, i) => (
              <div key={i} className="flex gap-3 items-start">
                <div
                  className="w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold shrink-0 mt-0.5"
                  style={{ backgroundColor: `${cat.color}20`, color: cat.color }}
                >
                  {i + 1}
                </div>
                <p className="text-sm text-white/80 leading-relaxed">{edit}</p>
              </div>
            ))}
          </div>

          <div className="pt-2 border-t border-white/10">
            <div className="text-xs text-white/40 mb-2">Hashtag Rekomendasi</div>
            <div className="flex flex-wrap gap-1.5">
              {moment.hashtags.map((tag, i) => (
                <span
                  key={i}
                  className="text-xs px-2 py-1 rounded-lg"
                  style={{ backgroundColor: `${cat.color}15`, color: cat.color }}
                >
                  {tag}
                </span>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Main Component ───────────────────────────────────────────────────────────

export default function ViralClipFinder() {
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [videoPreview, setVideoPreview] = useState<string | null>(null);
  const [videoDuration, setVideoDuration] = useState<number | null>(null);
  const [context, setContext] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [result, setResult] = useState<AnalysisResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadingStep, setLoadingStep] = useState(0);

  const [isCutting, setIsCutting] = useState(false);
  const [cutProgress, setCutProgress] = useState("");
  const [cutClips, setCutClips] = useState<CutResult[]>([]);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const LOADING_STEPS = [
    "Nonton videonya dari awal...",
    "Dengerin audio & konteksnya...",
    "Nyari momen yang worth diclip...",
    "Nyusun tutorial CapCut...",
    "Hampir selesai...",
  ];

  function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setVideoFile(file);
    setVideoPreview(URL.createObjectURL(file));
    setVideoDuration(null);
    setResult(null);
    setError(null);
    setCutClips([]);
  }

  async function analyze() {
    if (!videoFile) return;

    setIsLoading(true);
    setResult(null);
    setError(null);
    setCutClips([]);
    setLoadingStep(0);

    const stepInterval = setInterval(() => {
      setLoadingStep((s) => Math.min(s + 1, LOADING_STEPS.length - 1));
    }, 2200);

    try {
      const formData = new FormData();
      formData.append("file", videoFile);
      formData.append("context", context);

      const response = await fetch("/api/viral-clip", {
        method: "POST",
        body: formData,
      });

      const data = await response.json();
      if (data.error) throw new Error(data.error);
      if (!data.moments || !Array.isArray(data.moments)) {
        throw new Error("Format response tidak sesuai. Coba lagi.");
      }

      setResult(data as AnalysisResult);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Terjadi error tidak dikenal";
      setError(`Gagal menganalisis: ${msg}`);
    } finally {
      clearInterval(stepInterval);
      setIsLoading(false);
    }
  }

  const sortedMoments = result?.moments
    ? [...result.moments].sort((a, b) => b.viralScore - a.viralScore)
    : [];

  async function handleCutAll() {
    if (!videoFile || sortedMoments.length === 0) return;
    setIsCutting(true);
    setCutProgress("Memulai...");
    setCutClips([]);
    try {
      const mapped = sortedMoments.map((m) => ({
        timestamp: m.timestamp,
        why: m.why,
        overlay_text: m.title,
      }));
      const results = await cutVideoClips(videoFile, mapped, (msg) => setCutProgress(msg));
      setCutClips(results);
    } catch (err) {
      alert("Gagal motong video. Coba pakai file MP4 yang lebih kecil ukurannya.");
    } finally {
      setIsCutting(false);
      setCutProgress("");
    }
  }

  function handleDownloadClip(clip: CutResult, index: number) {
    const a = document.createElement("a");
    a.href = clip.url;
    a.download = `viral_clip_${index + 1}.mp4`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  }

  return (
    <div
      className="min-h-screen text-white"
      style={{
        background: "linear-gradient(135deg, #0D0D0F 0%, #111118 50%, #0D0D0F 100%)",
        fontFamily: "'Inter', sans-serif",
      }}
    >
      <div className="max-w-2xl mx-auto px-4 py-8">

        {/* Header */}
        <div className="mb-8">
          <div className="flex items-center gap-2 mb-2">
            <div
              className="px-3 py-1 rounded-full text-xs font-bold tracking-wider"
              style={{ background: "linear-gradient(90deg, #FF6B6B, #FF9F1C)", color: "#fff" }}
            >
              BAYBO13 TOOLS
            </div>
          </div>
          <h1 className="text-3xl font-black tracking-tight leading-none mb-2">
            Viral Clip
            <span style={{ color: "#FF6B6B" }}> Finder</span>
          </h1>
          <p className="text-white/50 text-sm">
            Upload video mentahan — AI nonton sampai habis, cariin momen paling worth diclip, terus langsung dipotongin buat lo. Gak perlu nonton full lagi.
          </p>
        </div>

        {/* Upload */}
        <div
          className="rounded-2xl p-5 mb-6 border"
          style={{ borderColor: "rgba(255,107,107,0.2)", backgroundColor: "rgba(255,255,255,0.03)" }}
        >
          <div className="space-y-4">
            {!videoPreview ? (
              <div
                onClick={() => fileInputRef.current?.click()}
                className="border-2 border-dashed rounded-xl p-8 flex flex-col items-center justify-center text-center cursor-pointer transition-colors"
                style={{ borderColor: "rgba(255,107,107,0.35)", backgroundColor: "rgba(255,107,107,0.04)" }}
              >
                <input type="file" accept="video/mp4,video/quicktime" className="hidden" ref={fileInputRef} onChange={handleFileSelect} />
                <span className="text-4xl mb-3">🎬</span>
                <p className="text-sm font-bold text-white/80">Drop video mentahan di sini</p>
                <p className="text-xs text-white/40 mt-1">AI beneran nonton isi videonya, bukan nebak dari judul</p>
              </div>
            ) : (
              <div className="rounded-xl overflow-hidden border border-white/10 bg-black">
                <video
                  src={videoPreview}
                  controls
                  className="w-full max-h-[260px]"
                  onLoadedMetadata={(e) => setVideoDuration((e.target as HTMLVideoElement).duration)}
                />
                <div className="flex items-center justify-between px-3 py-2 bg-white/[0.03] text-xs text-white/50">
                  <span className="truncate">{videoFile?.name} {videoDuration ? `· ${formatDuration(videoDuration)}` : ""}</span>
                  <button onClick={() => fileInputRef.current?.click()} className="text-white/70 hover:text-white font-semibold shrink-0 ml-2">
                    Ganti video
                  </button>
                  <input type="file" accept="video/mp4,video/quicktime" className="hidden" ref={fileInputRef} onChange={handleFileSelect} />
                </div>
              </div>
            )}

            <div>
              <label className="text-xs font-semibold text-white/50 uppercase tracking-wider block mb-2">
                Konteks Tambahan <span className="text-white/30 normal-case font-normal">(opsional)</span>
              </label>
              <input
                type="text"
                value={context}
                onChange={(e) => setContext(e.target.value)}
                placeholder="cth: konten edukasi santai, fokus ke reaksi kaget, gaya kayak clip Baybo13..."
                className="w-full px-4 py-3 rounded-xl text-sm text-white placeholder-white/30 outline-none"
                style={{ backgroundColor: "rgba(255,255,255,0.06)", border: "1px solid rgba(255,255,255,0.1)" }}
              />
            </div>

            <button
              onClick={analyze}
              disabled={isLoading || !videoFile}
              className="w-full py-3.5 rounded-xl font-bold text-sm transition-all duration-200 disabled:opacity-40 disabled:cursor-not-allowed"
              style={{
                background: isLoading ? "rgba(255,107,107,0.3)" : "linear-gradient(135deg, #FF6B6B, #FF9F1C)",
                color: "#fff",
                boxShadow: isLoading ? "none" : "0 4px 24px rgba(255,107,107,0.3)",
              }}
            >
              {isLoading ? "⏳ Menganalisis..." : "🔍 Cari Momen Viral"}
            </button>
          </div>
        </div>

        {/* Loading */}
        {isLoading && (
          <div className="rounded-2xl p-8 mb-6 text-center border" style={{ borderColor: "rgba(255,107,107,0.15)", backgroundColor: "rgba(255,255,255,0.02)" }}>
            <div className="text-4xl mb-4 animate-bounce">🎬</div>
            <p className="text-white/70 font-medium mb-2">{LOADING_STEPS[loadingStep]}</p>
            <div className="w-48 h-1 bg-white/10 rounded-full mx-auto overflow-hidden">
              <div
                className="h-full rounded-full transition-all duration-1000"
                style={{
                  width: `${((loadingStep + 1) / LOADING_STEPS.length) * 100}%`,
                  background: "linear-gradient(90deg, #FF6B6B, #FF9F1C)",
                }}
              />
            </div>
          </div>
        )}

        {/* Error */}
        {error && (
          <div className="rounded-2xl p-4 mb-6 text-sm border" style={{ borderColor: "rgba(255,107,107,0.3)", backgroundColor: "rgba(255,107,107,0.08)", color: "#FF6B6B" }}>
            ⚠️ {error}
          </div>
        )}

        {/* Results */}
        {result && (
          <div className="space-y-4">
            <div
              className="rounded-2xl p-4 border"
              style={{ borderColor: "rgba(255,159,28,0.2)", backgroundColor: "rgba(255,159,28,0.05)" }}
            >
              <div className="flex items-start gap-3">
                <div className="text-2xl">🎯</div>
                <div>
                  <div className="flex gap-2 text-xs mb-2">
                    <span className="px-2 py-0.5 rounded-full" style={{ backgroundColor: "rgba(255,255,255,0.1)", color: "rgba(255,255,255,0.6)" }}>{videoFile?.name}</span>
                    <span className="px-2 py-0.5 rounded-full" style={{ backgroundColor: "rgba(255,255,255,0.1)", color: "rgba(255,255,255,0.6)" }}>{formatDuration(videoDuration || 0)}</span>
                    <span className="px-2 py-0.5 rounded-full" style={{ backgroundColor: "rgba(255,255,255,0.1)", color: "rgba(255,255,255,0.6)" }}>{result.moments.length} momen</span>
                  </div>
                  <p className="text-sm text-white/60 leading-relaxed">{result.overallStrategy}</p>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 pt-2">
              <div className="text-sm font-bold text-white/40 uppercase tracking-wider">Momen Terpotensial</div>
              <div className="flex-1 h-px bg-white/10" />
            </div>

            <button
              onClick={handleCutAll}
              disabled={isCutting || !videoFile}
              className="w-full py-3 rounded-xl font-bold text-sm transition-all disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-2"
              style={{ backgroundColor: "rgba(255,107,107,0.15)", color: "#FF6B6B", border: "1px solid rgba(255,107,107,0.3)" }}
            >
              {isCutting ? `⏳ ${cutProgress || "Memotong..."}` : "✂️ Potong Semua Momen Jadi Video"}
            </button>

            {sortedMoments.map((moment, i) => (
              <ClipCard
                key={i}
                moment={moment}
                index={i}
                cutResult={cutClips[i]}
                onDownload={handleDownloadClip}
              />
            ))}

            <div
              className="rounded-2xl p-4 text-center text-sm"
              style={{ backgroundColor: "rgba(255,255,255,0.03)", color: "rgba(255,255,255,0.4)" }}
            >
              💡 Tips: Download clip skor tertinggi dulu, tinggal import ke CapCut ikutin tutorialnya.
            </div>
          </div>
        )}

      </div>
    </div>
  );
}