import type { ReactNode } from "react";
import { deleteSelected, detachAudio, duplicateSelected, freezeFrame, splitAtPlayhead } from "../actions";
import { defaultFilters, store, useStore } from "../store";
import type { Clip, Filters, Motion, Project, Transition } from "../types";
import { applyLayout, applySpeed, autoFades, autoReframe, LAYOUTS, normalizeAudio } from "../lib/tools";
import { Btn, Color, Select, Slider } from "./ui";

const TRANSITIONS: [Transition, string][] = [["none", "Tidak ada"], ["fade", "Fade"], ["slide-left", "Geser dari kanan"], ["slide-right", "Geser dari kiri"], ["slide-up", "Geser dari bawah"], ["slide-down", "Geser dari atas"], ["zoom", "Zoom"], ["wipe", "Wipe"], ["circle", "Lingkaran"], ["blur", "Blur"], ["spin", "Putar"],
  ["glitch", "Glitch / RGB split"], ["whip", "Whip (geser cepat)"], ["flash", "Kilat putih"], ["blur-zoom", "Blur zoom"], ["swing", "Ayun"], ["iris", "Iris (buka dari tengah)"]];
const MOTIONS: [Motion, string][] = [["none", "Tidak ada"], ["zoom-in", "Zoom masuk"], ["zoom-out", "Zoom keluar"], ["pan-left", "Pan kiri"], ["pan-right", "Pan kanan"], ["shake", "Guncang"], ["pulse", "Denyut"], ["typewriter", "Mesin ketik (teks)"],
  ["float", "Mengapung"], ["orbit", "Orbit"], ["ken-burns", "Ken Burns"], ["wiggle", "Goyang pelan"]];
const PRESETS: [string, Partial<Filters>][] = [
  ["Normal", {}], ["Cerah", { brightness: 112, saturate: 120 }], ["Sinematik", { contrast: 118, saturate: 85, brightness: 95, sepia: 15 }],
  ["Vintage", { sepia: 55, contrast: 92, saturate: 80 }], ["Hitam Putih", { grayscale: 100, contrast: 110 }], ["Dingin", { hue: 15, saturate: 90 }],
  ["Hangat", { sepia: 25, saturate: 130 }], ["Vivid", { saturate: 165, contrast: 112 }], ["Pudar", { contrast: 80, brightness: 110, saturate: 75 }], ["Negatif", { invert: 100 }],
  ["Cyberpunk", { hue: 200, saturate: 180, contrast: 125, brightness: 96 }], ["Emas", { sepia: 40, hue: -12, saturate: 140, brightness: 104 }],
  ["Dramatis", { contrast: 140, saturate: 70, brightness: 88 }], ["Berkabut", { blur: 1.5, brightness: 112, contrast: 82 }],
  ["Replikasi", { grayscale: 100, contrast: 150, brightness: 82 }], ["Lembah", { hue: 95, saturate: 120, brightness: 98 }],
];
const SIZES: [string, number, number][] = [["16:9 YouTube (720p)", 1280, 720], ["16:9 Full HD", 1920, 1080], ["9:16 Reels/TikTok", 1080, 1920], ["1:1 Persegi", 1080, 1080], ["4:5 Feed", 1080, 1350], ["4:3 Klasik", 1440, 1080], ["21:9 Sinema", 1920, 822]];

function Section({ title, children, open = false }: { title: string; children: ReactNode; open?: boolean }) {
  return (
    <details open={open} className="border-b border-zinc-800">
      <summary className="cursor-pointer select-none px-3 py-2 text-xs font-semibold text-zinc-300">{title}</summary>
      <div className="space-y-2 px-3 pb-3">{children}</div>
    </details>
  );
}

function ProjectSettings({ p }: { p: Project }) {
  const set = (patch: Partial<Project>, key = "") => store.update((x) => ({ ...x, ...patch }), key);
  const current = SIZES.find(([, w, h]) => w === p.width && h === p.height);
  return (
    <>
      <Section title="Pengaturan Proyek" open>
        <Select label="Ukuran" value={current ? `${p.width}x${p.height}` : "custom"}
          options={[...SIZES.map(([l, w, h]): [string, string] => [`${w}x${h}`, l]), ["custom", "Kustom"]]}
          onChange={(v) => { if (v !== "custom") { const [width, height] = v.split("x").map(Number); set({ width, height }); } }} />
        {(["width", "height"] as const).map((k) => (
          <Slider key={k} label={k === "width" ? "Lebar" : "Tinggi"} value={p[k]} min={240} max={3840} step={2} unit="px"
            onChange={(v) => set({ [k]: Math.max(16, v) }, "size" + k)} />
        ))}
        <Select label="FPS" value={String(p.fps)} options={[["24", "24"], ["25", "25"], ["30", "30"], ["60", "60"]]} onChange={(v) => set({ fps: Number(v) })} />
        <Color label="Latar" value={p.background} onChange={(background) => set({ background }, "bg")} />
      </Section>
      <p className="p-3 text-[11px] leading-relaxed text-zinc-500">Pilih klip di timeline atau preview untuk mengatur transformasi, filter, transisi, audio, dan lainnya. Shift/Ctrl+klik untuk memilih banyak klip.</p>
    </>
  );
}

export default function Inspector() {
  const { project, selected, assets } = useStore();
  const clip = project.clips.find((c) => c.id === selected[0]);

  if (selected.length > 1) return (
    <div className="space-y-2 p-3">
      <p className="text-sm font-medium">{selected.length} klip dipilih</p>
      <div className="flex flex-wrap gap-1">
        <Btn onClick={duplicateSelected}>⧉ Duplikat</Btn>
        <Btn onClick={() => deleteSelected()}>🗑 Hapus</Btn>
        <Btn onClick={() => deleteSelected(true)}>⇆ Ripple</Btn>
      </div>
      <p className="pt-2 text-[10px] font-semibold uppercase tracking-wide text-zinc-500">Aksi massal</p>
      <div className="flex flex-wrap gap-1">
        <Btn onClick={splitAtPlayhead}>✂ Potong di playhead</Btn>
        <Btn onClick={autoFades}>🌊 Fade otomatis</Btn>
        <Btn onClick={autoReframe}>🎬 Reframe</Btn>
        <Btn onClick={() => void normalizeAudio()}>📊 Normalisasi audio</Btn>
      </div>
      <div className="flex flex-wrap gap-1">
        <Btn onClick={() => applySpeed(0.5)}>0.5×</Btn>
        <Btn onClick={() => applySpeed(1)}>1×</Btn>
        <Btn onClick={() => applySpeed(2)}>2×</Btn>
        <Btn onClick={() => applySpeed(4)}>4×</Btn>
      </div>
      <p className="pt-2 text-[10px] font-semibold uppercase tracking-wide text-zinc-500">Tata letak</p>
      <div className="flex flex-wrap gap-1">
        {LAYOUTS.map((l) => <Btn key={l.id} onClick={() => applyLayout(l.id)}>{l.label}</Btn>)}
      </div>
      <p className="text-[11px] text-zinc-500">Pilih satu klip untuk mengatur detailnya.</p>
    </div>
  );
  if (!clip) return <ProjectSettings p={project} />;

  const set = (patch: Partial<Clip>, key = Object.keys(patch).join()) => store.patchClip(clip.id, patch, `${clip.id}:${key}`);
  const asset = assets.find((a) => a.id === clip.assetId);
  const visual = clip.type !== "audio";
  const hasAudio = clip.type === "audio" || clip.type === "video";
  const media = clip.type === "video" || clip.type === "image";
  const timed = clip.type === "video" || clip.type === "audio";
  const maxDur = timed && asset ? (asset.duration - clip.inPoint) / clip.speed : 3600;
  const setSpeed = (v: number) => {
    const speed = Math.min(8, Math.max(0.1, v));
    set({ speed, duration: (clip.duration * clip.speed) / speed }, "speed");
  };
  const num = (label: string, k: "x" | "y" | "rotation" | "radius" | "vignette" | "strokeWidth" | "shadow" | "fontSize", min: number, max: number) => (
    <Slider label={label} value={clip[k]} min={min} max={max} onChange={(v) => set({ [k]: v })} />
  );

  return (
    <div key={clip.id}>
      <div className="space-y-2 border-b border-zinc-800 p-3">
        <input aria-label="Nama klip" value={clip.name} disabled={!!clip.assetId} onChange={(e) => set({ name: e.target.value })} className="w-full rounded bg-zinc-800 px-2 py-1 text-xs disabled:opacity-60" />
        <div className="flex flex-wrap gap-1">
          <Btn onClick={duplicateSelected}>Duplikat</Btn>
          <Btn onClick={() => deleteSelected()}>Hapus</Btn>
          {clip.type === "video" && <Btn onClick={() => detachAudio(clip)} disabled={clip.muted}>Pisah audio</Btn>}
          {clip.type === "video" && <Btn onClick={() => freezeFrame(clip)}>Freeze frame</Btn>}
        </div>
      </div>

      {clip.type === "text" && (
        <Section title="Teks" open>
          <textarea aria-label="Isi teks" value={clip.text} rows={3} onChange={(e) => set({ text: e.target.value })} className="w-full rounded bg-zinc-800 p-2 text-sm" />
          <Select label="Font" value={clip.font} options={["Arial", "Impact", "Georgia", "Times New Roman", "Courier New", "Verdana", "Trebuchet MS", "Comic Sans MS"].map((f) => [f, f])} onChange={(font) => set({ font })} />
          {num("Ukuran", "fontSize", 10, 300)}
          <div className="flex gap-1">
            <Btn active={clip.bold} onClick={() => set({ bold: !clip.bold })}><b>B</b></Btn>
            <Btn active={clip.italic} onClick={() => set({ italic: !clip.italic })}><i>I</i></Btn>
            {(["left", "center", "right"] as const).map((a) => <Btn key={a} active={clip.align === a} onClick={() => set({ align: a })}>{a === "left" ? "Kiri" : a === "center" ? "Tengah" : "Kanan"}</Btn>)}
          </div>
          <Color label="Warna" value={clip.color} onChange={(color) => set({ color })} />
          <Color label="Garis tepi" value={clip.strokeColor} onChange={(strokeColor) => set({ strokeColor })} />
          {num("Tebal tepi", "strokeWidth", 0, 30)}
          <Color label="Kotak latar" value={clip.textBg} onChange={(textBg) => set({ textBg })} />
          <Slider label="Opasitas ltr" value={clip.textBgOpacity * 100} min={0} max={100} onChange={(v) => set({ textBgOpacity: v / 100 })} />
          {num("Bayangan", "shadow", 0, 60)}
        </Section>
      )}

      {clip.type === "color" && (
        <Section title="Warna" open>
          <Color label="Warna 1" value={clip.color} onChange={(color) => set({ color })} />
          <Color label="Warna 2" value={clip.color2 || clip.color} onChange={(color2) => set({ color2 })} />
        </Section>
      )}

      <Section title="Waktu & Kecepatan" open={clip.type !== "text"}>
        <Slider label="Mulai (s)" value={clip.start} min={0} max={Math.max(60, clip.start + 30)} step={0.1} onChange={(v) => set({ start: Math.max(0, v) })} />
        <Slider label="Durasi (s)" value={clip.duration} min={0.1} max={timed ? maxDur : Math.max(30, clip.duration)} step={0.1}
          onChange={(v) => set({ duration: Math.min(maxDur, Math.max(0.1, v)) })} />
        {timed && (
          <>
            <Slider label="Kecepatan ×" value={clip.speed} min={0.1} max={8} step={0.05} onChange={setSpeed} />
            <div className="flex flex-wrap gap-1">{[0.25, 0.5, 1, 1.5, 2, 4].map((s) => <Btn key={s} active={clip.speed === s} onClick={() => setSpeed(s)}>{s}×</Btn>)}</div>
          </>
        )}
      </Section>

      {hasAudio && (
        <Section title="Audio" open={clip.type === "audio"}>
          <Slider label="Volume %" value={clip.volume * 100} min={0} max={200} onChange={(v) => set({ volume: Math.max(0, v / 100) })} />
          <Btn active={clip.muted} onClick={() => set({ muted: !clip.muted })}>{clip.muted ? "Dibisukan" : "Bisukan"}</Btn>
        </Section>
      )}

      <Section title="Fade, Transisi & Animasi">
        <Slider label="Fade in (s)" value={clip.fadeIn} min={0} max={5} step={0.1} onChange={(v) => set({ fadeIn: Math.max(0, v) })} />
        <Slider label="Fade out (s)" value={clip.fadeOut} min={0} max={5} step={0.1} onChange={(v) => set({ fadeOut: Math.max(0, v) })} />
        {visual && (
          <>
            <Select label="Masuk" value={clip.transitionIn} options={TRANSITIONS} onChange={(transitionIn) => set({ transitionIn })} />
            <Select label="Keluar" value={clip.transitionOut} options={TRANSITIONS} onChange={(transitionOut) => set({ transitionOut })} />
            <Slider label="Lama (s)" value={clip.transitionDur} min={0.1} max={3} step={0.1} onChange={(v) => set({ transitionDur: Math.max(0.1, v) })} />
            <Select label="Animasi" value={clip.motion} options={MOTIONS} onChange={(motion) => set({ motion })} />
          </>
        )}
      </Section>

      {visual && (
        <Section title="Transformasi">
          {num("Posisi X", "x", -project.width, project.width)}
          {num("Posisi Y", "y", -project.height, project.height)}
          <Slider label="Skala %" value={clip.scale * 100} min={5} max={400} onChange={(v) => set({ scale: Math.max(0.01, v / 100) })} />
          {num("Rotasi°", "rotation", -180, 180)}
          <Slider label="Opasitas %" value={clip.opacity * 100} min={0} max={100} onChange={(v) => set({ opacity: Math.min(1, Math.max(0, v / 100)) })} />
          {clip.type !== "text" && num("Sudut bulat", "radius", 0, 50)}
          {media && <Select label="Pas layar" value={clip.fit} options={[["contain", "Muat (contain)"], ["cover", "Penuhi (cover)"], ["stretch", "Regangkan"]]} onChange={(fit) => set({ fit })} />}
          <Select label="Blend" value={clip.blend} options={(["source-over", "multiply", "screen", "overlay", "lighten", "darken", "difference"] as GlobalCompositeOperation[]).map((b) => [b, b === "source-over" ? "normal" : b])} onChange={(blend) => set({ blend })} />
          <div className="flex flex-wrap gap-1">
            <Btn active={clip.flipH} onClick={() => set({ flipH: !clip.flipH })}>Balik ↔</Btn>
            <Btn active={clip.flipV} onClick={() => set({ flipV: !clip.flipV })}>Balik ↕</Btn>
            <Btn onClick={() => set({ x: 0, y: 0, scale: 1, rotation: 0, flipH: false, flipV: false }, "reset")}>Reset</Btn>
          </div>
          {media && (
            <div className="flex flex-wrap gap-1">
              <Btn onClick={() => set({ scale: 0.33, x: Math.round(project.width * 0.31), y: Math.round(project.height * 0.3), radius: 8 }, "pip")}>PiP</Btn>
              <Btn onClick={() => set({ scale: 0.5, x: -project.width / 4, y: 0 }, "l")}>Belah kiri</Btn>
              <Btn onClick={() => set({ scale: 0.5, x: project.width / 4, y: 0 }, "r")}>Belah kanan</Btn>
            </div>
          )}
        </Section>
      )}

      {media && (
        <Section title="Crop">
          {(["left", "right", "top", "bottom"] as const).map((k) => (
            <Slider key={k} label={{ left: "Kiri %", right: "Kanan %", top: "Atas %", bottom: "Bawah %" }[k]} value={clip.crop[k]} min={0} max={49}
              onChange={(v) => set({ crop: { ...clip.crop, [k]: Math.min(49, Math.max(0, v)) } }, "crop" + k)} />
          ))}
        </Section>
      )}

      {visual && (
        <Section title="Filter & Warna">
          <div className="flex flex-wrap gap-1">{PRESETS.map(([n, f]) => <Btn key={n} onClick={() => set({ filters: { ...defaultFilters(), ...f } }, "preset" + n)}>{n}</Btn>)}</div>
          {([["brightness", "Kecerahan", 0, 200], ["contrast", "Kontras", 0, 200], ["saturate", "Saturasi", 0, 200], ["hue", "Hue°", -180, 180], ["blur", "Blur", 0, 40], ["grayscale", "Abu-abu", 0, 100], ["sepia", "Sepia", 0, 100], ["invert", "Invert", 0, 100]] as const).map(([k, l, a, b]) => (
            <Slider key={k} label={l} value={clip.filters[k]} min={a} max={b} onChange={(v) => set({ filters: { ...clip.filters, [k]: v } }, "f" + k)} />
          ))}
          {clip.type !== "text" && num("Vignette", "vignette", 0, 100)}
        </Section>
      )}

      {media && (
        <Section title="Green Screen (Chroma Key)">
          <Btn active={clip.chroma.enabled} onClick={() => set({ chroma: { ...clip.chroma, enabled: !clip.chroma.enabled } })}>{clip.chroma.enabled ? "Aktif" : "Aktifkan"}</Btn>
          <Color label="Warna kunci" value={clip.chroma.color} onChange={(color) => set({ chroma: { ...clip.chroma, color } }, "ck")} />
          <Slider label="Toleransi" value={clip.chroma.tolerance} min={10} max={250} onChange={(tolerance) => set({ chroma: { ...clip.chroma, tolerance } }, "ct")} />
        </Section>
      )}
    </div>
  );
}
