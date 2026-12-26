import { useMemo, useState } from "react";
import { analysableClips, applyLayout, applySpeed, autoDuck, autoFades, autoReframe, beatsToMarkers, closeGaps, FORMATS, LAYOUTS, normalizeAudio, planSilence, removeSilence, setFormat, splitAtMarkers } from "../lib/tools";
import { useStore } from "../store";
import type { Asset } from "../types";
import { cn } from "../utils/cn";
import { Btn, Modal, Slider } from "./ui";

const TABS = [["otomatis", "Otomatis"], ["format", "Kanvas"], ["kreatif", "Kreatif"], ["audio", "Audio"]] as const;

function Card({ title, desc, children }: { title: string; desc?: string; children: React.ReactNode }) {
  return (
    <section className="rounded-lg border border-zinc-800 bg-zinc-800/30 p-3">
      <h3 className="text-xs font-semibold text-zinc-200">{title}</h3>
      {desc && <p className="mb-2 mt-0.5 text-[11px] leading-snug text-zinc-500">{desc}</p>}
      <div className={cn("mt-2", !desc && "mt-1")}>{children}</div>
    </section>
  );
}

export default function SmartTools({ onClose }: { onClose: () => void }) {
  const { project, assets, selected } = useStore();
  const [tab, setTab] = useState<(typeof TABS)[number][0]>("otomatis");
  const [reframe, setReframe] = useState(true);
  const [sens, setSens] = useState(1.6);
  const [duck, setDuck] = useState(0.3);
  const [thr, setThr] = useState(-38);
  const [minSil, setMinSil] = useState(0.35);
  const [silSel, setSilSel] = useState(false);
  const [markSel, setMarkSel] = useState(false);
  // Pratinjau jump-cut: dihitung ulang saat slider/klip berubah, belum mengubah proyek.
  const silenceOpts = { thresholdDb: thr, minSilence: minSil, padding: 0.08, onlySelected: silSel };
  const plans = useMemo(() => planSilence(project, assets, selected, silenceOpts), [project, assets, selected, thr, minSil, silSel]); // eslint-disable-line react-hooks/exhaustive-deps
  const silenceClipped = plans.reduce((n, pl) => n + pl.removed, 0);
  const silenceParts = plans.reduce((n, pl) => n + pl.pieces.length, 0);
  const analyzable = analysableClips(project, assets, selected, false);
  const audioAssets: Asset[] = assets.filter((a) => a.type === "audio" || a.peaks?.length);
  const [beatAsset, setBeatAsset] = useState("");
  // Media dimuat asinkron: pastikan selalu ada aset terpilih yang valid.
  const activeBeatAsset = audioAssets.find((a) => a.id === beatAsset) ?? audioAssets[0];
  const selCount = selected.length;

  return (
    <Modal title="Perkakas pintar" onClose={onClose}>
      <div className="flex gap-1 rounded-lg bg-zinc-800 p-1">
        {TABS.map(([id, label]) => (
          <Btn key={id} active={tab === id} className="flex-1" onClick={() => setTab(id)}>{label}</Btn>
        ))}
      </div>

      {tab === "otomatis" && (
        <div className="space-y-2">
          <Card title="🧹 Rapatkan celah" desc="Sambungkan klip pada tiap track tanpa jeda.">
            <Btn className="w-full" onClick={closeGaps}>Rapatkan timeline</Btn>
          </Card>
          <Card title="✂ Potong di penanda" desc={`Ada ${project.markers.length} penanda. Klip yang dilewatinya akan dipotong otomatis.`}>
            <label className="mb-2 flex items-center gap-2 text-[11px] text-zinc-400">
              <input type="checkbox" checked={markSel} onChange={(e) => setMarkSel(e.target.checked)} className="accent-violet-500" />
              Hanya klip terpilih ({selCount})
            </label>
            <Btn className="w-full" disabled={!project.markers.length || (markSel && !selCount)} onClick={() => splitAtMarkers(markSel)}>Potong pada semua penanda</Btn>
          </Card>
          <Card title="🔇 Hapus jeda hening" desc="Auto jump-cut dari gelombang audio: bagian sunyi dibuang, klip lain di track yang sama ikut dirapatkan.">
            {!analyzable ? (
              <p className="text-[11px] text-zinc-500">Belum ada klip audio/video dengan data gelombang. Impor media dulu — analisis gelombang berjalan otomatis setelah impor.</p>
            ) : (
              <>
                <Slider label="Ambang" value={thr} min={-60} max={-10} step={1} unit="dBFS" onChange={setThr} />
                <div className="mt-1"><Slider label="Min. hening" value={minSil} min={0.1} max={2} step={0.05} unit="dtk" onChange={setMinSil} /></div>
                <label className="mt-1 flex items-center gap-2 text-[11px] text-zinc-400">
                  <input type="checkbox" checked={silSel} onChange={(e) => setSilSel(e.target.checked)} className="accent-violet-500" />
                  Hanya klip terpilih ({selCount})
                </label>
                {silSel && !selCount && <p className="mt-1 text-[11px] text-amber-300">Belum ada klip terpilih — pilih klip di timeline atau matikan opsi ini.</p>}
                <p className="mt-2 rounded bg-zinc-800/70 px-2 py-1.5 text-[11px] leading-relaxed text-zinc-300">
                  {plans.length
                    ? <><b>{plans.length} klip</b> · {silenceParts} bagian dipertahankan · <b>{silenceClipped.toFixed(1)} dtk</b> hening dibuang</>
                    : "Tidak ada jeda hening di atas ambang pada klip yang dianalisis."}
                </p>
                <Btn className="mt-2 w-full" disabled={!plans.length} onClick={() => removeSilence({ ...silenceOpts, ripple: true })}>Hapus jeda hening</Btn>
              </>
            )}
          </Card>
          <Card title="🎬 Auto-reframe" desc={selCount ? `${selCount} klip terpilih akan memenuhi kanvas.` : "Tanpa seleksi: semua klip visual memenuhi kanvas."}>
            <Btn className="w-full" onClick={autoReframe}>Reframe klip</Btn>
          </Card>
          <Card title="🌊 Fade otomatis" desc="Beri fade masuk/keluar halus pada klip terpilih.">
            <div className="flex gap-2">
              <Btn className="flex-1" onClick={() => autoFades(0.6)}>Halus (0.6s)</Btn>
              <Btn className="flex-1" onClick={() => autoFades(1.2)}>Lembut (1.2s)</Btn>
            </div>
          </Card>
        </div>
      )}

      {tab === "format" && (
        <div className="space-y-2">
          <Card title="📐 Format kanvas" desc={reframe ? "Klip visual otomatis diisi penuh agar tidak ada bilah hitam." : "Ukuran berubah tanpa mengubah posisi klip."}>
            <label className="mb-2 flex items-center gap-2 text-[11px] text-zinc-400">
              <input type="checkbox" checked={reframe} onChange={(e) => setReframe(e.target.checked)} className="accent-violet-500" />
              Auto-reframe saat ganti format
            </label>
            <div className="grid grid-cols-2 gap-2">
              {FORMATS.map((f) => (
                <button type="button" key={f.id} onClick={() => setFormat(f.w, f.h, reframe)}
                  className={cn("cursor-pointer rounded-lg border p-2 text-left hover:border-violet-500", project.width === f.w && project.height === f.h ? "border-violet-500 bg-violet-500/10" : "border-zinc-700 bg-zinc-800/60")}>
                  <span className="block text-xs font-medium">{f.label}</span>
                  <span className="block text-[10px] text-zinc-500">{f.w}×{f.h} · {f.hint}</span>
                </button>
              ))}
            </div>
          </Card>
          <Card title="🔧 Ukuran khusus">
            <CustomSize />
          </Card>
        </div>
      )}

      {tab === "kreatif" && (
        <div className="space-y-2">
          <Card title="🪟 Tata letak banyak klip" desc={`Pilih ${selCount || "beberapa"} klip di timeline (Ctrl+klik) lalu terapkan.`}>
            <div className="grid grid-cols-2 gap-2">
              {LAYOUTS.map((l) => <Btn key={l.id} className="py-2" onClick={() => applyLayout(l.id)}>{l.label}</Btn>)}
            </div>
          </Card>
          <Card title="⏩ Kecepatan" desc="Ubah kecepatan klip terpilih; durasi menyesuaikan otomatis.">
            <div className="flex flex-wrap gap-2">
              {[0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4].map((s) => (
                <Btn key={s} className="flex-1" onClick={() => applySpeed(s)}>{s}×</Btn>
              ))}
            </div>
          </Card>
        </div>
      )}

      {tab === "audio" && (
        <div className="space-y-2">
          <Card title="🎵 Penanda ketukan" desc="Deteksi ketukan musik dari gelombang audio, lalu jadikan penanda agar potongan sinkron.">
            {!audioAssets.length ? <p className="text-[11px] text-zinc-500">Impor file audio dulu.</p> : (
              <>
                <select value={activeBeatAsset?.id ?? ""} onChange={(e) => setBeatAsset(e.target.value)} className="mb-2 w-full rounded bg-zinc-800 px-2 py-1.5 text-sm">
                  {audioAssets.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
                <Slider label="Sensitivitas" value={sens} min={1.05} max={3} step={0.05} onChange={setSens} />
                <Btn className="mt-2 w-full" onClick={() => activeBeatAsset && beatsToMarkers(activeBeatAsset, sens)}>Deteksi ketukan</Btn>
              </>
            )}
          </Card>
          <Card title="🎧 Ducking otomatis" desc="Kecilkan musik saat ada video yang bersuara (podcast, vlog).">
            <Slider label="Level musik" value={duck} min={0.05} max={0.9} step={0.05} onChange={setDuck} />
            <Btn className="mt-2 w-full" onClick={() => autoDuck(duck)}>Terapkan ducking</Btn>
          </Card>
          <Card title="📊 Normalisasi" desc="Samakan keras suara klip audio terpilih.">
            <Btn className="w-full" onClick={() => void normalizeAudio()}>Normalisasi audio terpilih</Btn>
          </Card>
        </div>
      )}
    </Modal>
  );
}

function CustomSize() {
  const { project } = useStore();
  const [w, setW] = useState(project.width);
  const [h, setH] = useState(project.height);
  const presets: [string, number, number][] = [["16:9", 16, 9], ["9:16", 9, 16], ["1:1", 1, 1], ["4:5", 4, 5], ["4:3", 4, 3], ["21:9", 21, 9]];
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2 text-[11px] text-zinc-400">
        <input type="number" value={w} min={64} max={7680} onChange={(e) => setW(Number(e.target.value))} className="w-24 rounded bg-zinc-800 px-2 py-1 text-right" />
        <span>×</span>
        <input type="number" value={h} min={64} max={4320} onChange={(e) => setH(Number(e.target.value))} className="w-24 rounded bg-zinc-800 px-2 py-1 text-right" />
        <Btn className="ml-auto" onClick={() => setFormat(w, h, true)}>Terapkan</Btn>
      </div>
      <div className="flex flex-wrap gap-1">
        {presets.map(([l, rw, rh]) => (
          <Btn key={l} onClick={() => {
            const base = 1920;
            const [nw, nh] = rw >= rh ? [base, Math.round((base * rh) / rw)] : [Math.round((1080 * rw) / rh), 1080];
            setW(nw); setH(nh); setFormat(nw, nh, true);
          }}>{l}</Btn>
        ))}
      </div>
    </div>
  );
}
