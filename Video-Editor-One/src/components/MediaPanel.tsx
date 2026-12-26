import { useRef, useState } from "react";
import { Link2, Loader2 } from "lucide-react";
import { addAssetClip, addClip, importFiles, importSrt, toast } from "../actions";
import { db } from "../lib/db";
import { engine } from "../lib/engine";
import { download, isStreamed, prettySize, safeName, upgradeAsset, type LinkProgress } from "../lib/media";
import { toSrt } from "../lib/srt";
import { store, useStore } from "../store";
import type { Asset, Clip } from "../types";
import { cn } from "../utils/cn";
import { Btn, timecode } from "./ui";

const TEXTS: [string, Partial<Clip>][] = [
  ["Judul Besar", { text: "JUDUL BESAR", fontSize: 110, font: "Impact", motion: "zoom-in", fadeIn: 0.5 }],
  ["Teks Biasa", { text: "Teks Anda", fontSize: 56, bold: false }],
  ["Subtitle", { text: "Tulis subtitle di sini", fontSize: 40, y: 270, textBgOpacity: 0.6, shadow: 0 }],
  ["Lower Third", { text: "Nama Pembicara\nJabatan", fontSize: 38, align: "left", x: -340, y: 230, textBg: "#7c3aed", textBgOpacity: 0.9, transitionIn: "slide-right", transitionOut: "fade" }],
  ["Neon", { text: "NEON", fontSize: 130, color: "#e879f9", strokeColor: "#701a75", strokeWidth: 3, shadow: 30, motion: "pulse" }],
  ["Outline YouTube", { text: "WOW!!", fontSize: 140, font: "Impact", color: "#fde047", strokeWidth: 10, transitionIn: "spin" }],
  ["Mesin Ketik", { text: "Halo, ini efek ketik...", font: "Courier New", fontSize: 52, motion: "typewriter" }],
  ["Watermark", { text: "@channelku", fontSize: 30, x: 500, y: -310, opacity: 0.6, duration: 30 }],
  ["Judul Iris", { text: "JUDUL IRIS", fontSize: 96, font: "Impact", transitionIn: "iris", transitionOut: "iris", transitionDur: 1 }],
  ["Judul Glitch", { text: "G L I T C H", fontSize: 100, font: "Impact", color: "#22d3ee", transitionIn: "glitch", transitionDur: 1.2, motion: "wiggle" }],
  ["Judul Kilat", { text: "FLASH!", fontSize: 120, font: "Impact", color: "#fde047", transitionIn: "flash", transitionOut: "flash" }],
  ["Judul Mengapung", { text: "Judul lembut", fontSize: 64, motion: "float", color: "#e9d5ff" }],
  ["Judul Ken Burns", { text: "Judul bergerak", fontSize: 72, motion: "ken-burns", duration: 6 }],
];
const EMOJI = ["😀", "😂", "😍", "😎", "🤯", "🔥", "✨", "🎉", "❤️", "👍", "👉", "⬇️", "⭐", "💯", "🔔", "✅", "❌", "❓", "🚀", "🎵"];
const BACKGROUNDS: [string, string][] = [["#000000", ""], ["#ffffff", ""], ["#00ff00", ""], ["#7c3aed", "#db2777"], ["#0ea5e9", "#1e3a8a"], ["#f97316", "#facc15"], ["#111827", "#374151"], ["#10b981", "#064e3b"]];

export default function MediaPanel() {
  const { assets, project } = useStore();
  const [tab, setTab] = useState<"media" | "teks" | "elemen">("media");
  const fileRef = useRef<HTMLInputElement>(null);
  const srtRef = useRef<HTMLInputElement>(null);
  const [jobs, setJobs] = useState<Record<string, string>>({});
  const linkBusy = Object.values(jobs);
  const missing = new Set(project.clips.filter((c) => c.assetId && !assets.some((a) => a.id === c.assetId)).map((c) => c.name));

  /** Lengkapi media tautan menjadi salinan lokal (diperlukan mix offline & ekspor presisi). */
  async function saveLocal(a: Asset) {
    setJobs((j) => ({ ...j, [a.id]: `menyimpan ${a.name}…` }));
    try {
      const up = await upgradeAsset(a.id, (p: LinkProgress) =>
        setJobs((j) => ({
          ...j,
          [a.id]: p.phase === "mengunduh"
            ? `${a.name}: ${prettySize(p.received)}${p.total ? ` / ${prettySize(p.total)}` : ""}`
            : `${a.name}: ${p.phase}`,
        })));
      toast(`"${up.name}" kini tersimpan di perangkat — ekspor presisi & mix audio aktif`);
    } catch (e) {
      toast(`Gagal menyimpan salinan: ${(e as Error).message}`);
    } finally {
      setJobs((j) => {
        const next = { ...j };
        delete next[a.id];
        return next;
      });
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex gap-1 border-b border-zinc-800 p-2">
        {(["media", "teks", "elemen"] as const).map((t) => (
          <Btn key={t} active={tab === t} onClick={() => setTab(t)} className="flex-1 capitalize">{t}</Btn>
        ))}
      </div>
      <div className="min-h-0 flex-1 overflow-auto p-3">
        {tab === "media" && (
          <>
            <button type="button" onClick={() => fileRef.current?.click()}
              className="w-full cursor-pointer rounded-lg border border-dashed border-violet-500/60 bg-violet-500/10 px-3 py-4 text-sm hover:bg-violet-500/20">
              <b>+ Impor media</b>
              <span className="mt-1 block text-[11px] text-zinc-400">Video, audio, gambar, atau .srt (bisa juga seret ke jendela)</span>
            </button>
            <input ref={fileRef} type="file" multiple hidden accept="video/*,audio/*,image/*,.srt,.mkv,.mov"
              onChange={(e) => { if (e.target.files) importFiles(Array.from(e.target.files)); e.target.value = ""; }} />
            <button type="button" onClick={() => window.dispatchEvent(new CustomEvent("link-dialog"))}
              className="mt-2 flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-sky-500/50 bg-sky-500/10 px-3 py-2.5 text-xs font-medium text-sky-200 transition-colors hover:bg-sky-500/20">
              <Link2 className="h-3.5 w-3.5" /> Impor dari tautan…
            </button>
            {!!linkBusy.length && (
              <p className="mt-2 flex items-center gap-1.5 text-[11px] text-sky-300">
                <Loader2 className="h-3 w-3 animate-spin" /> {linkBusy.join(", ")}
              </p>
            )}
            {missing.size > 0 && <p className="mt-3 rounded bg-amber-500/15 p-2 text-[11px] text-amber-300">Media hilang, impor ulang: {[...missing].join(", ")}</p>}
            <div className="mt-3 grid grid-cols-2 gap-2">
              {assets.map((a) => (
                <div key={a.id} draggable onDragStart={(e) => e.dataTransfer.setData("asset", a.id)} onDoubleClick={() => addAssetClip(a)}
                  className="group relative cursor-grab overflow-hidden rounded-lg border border-zinc-800 bg-zinc-800/60">
                  <div className="grid h-16 place-items-center bg-black text-2xl">
                    {a.thumb ? <img src={a.thumb} alt="" className="h-full w-full object-cover" /> : "🎵"}
                  </div>
                  <div className="truncate px-1.5 pt-1 text-[11px]" title={a.name}>{a.name}</div>
                  <div className="flex items-center justify-between px-1.5 pb-1 text-[10px] text-zinc-500">
                    <span title={jobs[a.id]}>{jobs[a.id] ? <span className="text-sky-300">menyimpan…</span> : a.type === "image" ? `${a.width}×${a.height}` : timecode(a.duration)}</span>
                    <div className="flex items-center gap-1">
                      {isStreamed(a) && (
                        <button type="button" title={jobs[a.id] || "Simpan salinan lokal agar ekspor presisi & mix audio bekerja"} disabled={!!jobs[a.id]}
                          onClick={() => void saveLocal(a)}
                          className="cursor-pointer rounded bg-sky-600/80 px-1.5 text-white transition-colors hover:bg-sky-500 disabled:opacity-60">
                          {jobs[a.id] ? <Loader2 className="h-3 w-3 animate-spin" /> : "⬇"}
                        </button>
                      )}
                      <button type="button" className="cursor-pointer rounded bg-violet-600 px-1.5 text-white" onClick={() => addAssetClip(a)}>+ Tambah</button>
                    </div>
                  </div>
                  {isStreamed(a) && !jobs[a.id] && (
                    <span title={a.srcUrl} className="absolute left-1 top-1 flex items-center gap-0.5 rounded bg-sky-500/85 px-1 text-[9px] font-semibold text-white">
                      <Link2 className="h-2.5 w-2.5" /> tautan
                    </span>
                  )}
                  <button type="button" title="Hapus media" className="absolute right-1 top-1 cursor-pointer rounded bg-black/70 px-1.5 text-xs md:opacity-0 group-hover:opacity-100"
                    onClick={() => {
                      if (!confirm(`Hapus "${a.name}" beserta klipnya?`)) return;
                      store.removeAsset(a.id);
                      db.deleteAsset(a.id);
                    }}>✕</button>
                </div>
              ))}
            </div>
            {!assets.length && <p className="mt-4 text-center text-xs text-zinc-500">Belum ada media.</p>}
          </>
        )}
        {tab === "teks" && (
          <div className="space-y-2">
            {TEXTS.map(([label, extra]) => (
              <button type="button" key={label} onClick={() => addClip("text", { name: label, ...extra })}
                className="w-full cursor-pointer rounded-lg bg-zinc-800 px-3 py-3 text-left text-sm hover:bg-zinc-700">+ {label}</button>
            ))}
            <h3 className="pt-3 text-xs font-semibold text-zinc-400">Subtitle</h3>
            <div className="flex gap-2">
              <Btn onClick={() => srtRef.current?.click()} className="flex-1">Impor SRT</Btn>
              <Btn className="flex-1" onClick={() => {
                const srt = toSrt(project.clips);
                if (!srt) return toast("Belum ada klip teks");
                download(new Blob([srt], { type: "text/plain" }), `${safeName(project.name)}.srt`);
              }}>Ekspor SRT</Btn>
            </div>
            <input ref={srtRef} type="file" accept=".srt,.vtt" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) importSrt(f); e.target.value = ""; }} />
          </div>
        )}
        {tab === "elemen" && (
          <div className="space-y-4">
            <section>
              <h3 className="mb-2 text-xs font-semibold text-zinc-400">Latar warna & gradasi</h3>
              <div className="grid grid-cols-4 gap-2">
                {BACKGROUNDS.map(([a, b]) => (
                  <button type="button" key={a + b} title="Tambah latar" className="h-10 cursor-pointer rounded-md border border-zinc-700"
                    style={{ background: b ? `linear-gradient(135deg,${a},${b})` : a }}
                    onClick={() => addClip("color", { name: "Latar", color: a, color2: b })} />
                ))}
              </div>
            </section>
            <section>
              <h3 className="mb-2 text-xs font-semibold text-zinc-400">Stiker emoji</h3>
              <div className="grid grid-cols-5 gap-1">
                {EMOJI.map((e) => (
                  <button type="button" key={e} className="cursor-pointer rounded-md py-1 text-2xl hover:bg-zinc-800"
                    onClick={() => addClip("text", { name: `Stiker ${e}`, text: e, fontSize: 140, shadow: 0, transitionIn: "zoom" })}>{e}</button>
                ))}
              </div>
            </section>
            <section>
              <h3 className="mb-2 text-xs font-semibold text-zinc-400">Bentuk</h3>
              <div className="grid grid-cols-2 gap-2">
                <Btn onClick={() => addClip("color", { name: "Kotak", color: "#ef4444", scale: 0.3 })}>■ Kotak</Btn>
                <Btn onClick={() => addClip("color", { name: "Bar bawah", color: "#000000", scale: 1, y: project.height * 0.85, opacity: 0.6 })}>▁ Bar bawah</Btn>
              </div>
              <p className="mt-2 text-[11px] text-zinc-500">Elemen ditambahkan pada posisi playhead ({timecode(engine.time)}).</p>
            </section>
          </div>
        )}
      </div>
      <p className={cn("border-t border-zinc-800 p-2 text-[10px] text-zinc-500", tab !== "media" && "hidden")}>Media tetap di perangkat Anda — tidak diunggah ke server.</p>
    </div>
  );
}
