import { memo, useEffect, useMemo, useRef, useState, type DragEvent, type PointerEvent as RPointerEvent } from "react";
import { addAssetClip, addTrack, copySelected, deleteSelected, detachAudio, duplicateSelected, freezeFrame, splitAtPlayhead, toast, toggleMarker } from "../actions";
import { engine } from "../lib/engine";
import { applySpeed } from "../lib/tools";
import { projectDuration, store, useStore } from "../store";
import type { Asset, Clip, Track } from "../types";
import { cn } from "../utils/cn";
import { Btn, timecode, usePlayhead } from "./ui";

const HEAD = 116;
const ROW = 48;
const COLORS = { video: "bg-indigo-700", image: "bg-emerald-700", audio: "bg-teal-800", text: "bg-amber-700", color: "bg-fuchsia-800" };

function Wave({ asset, clip }: { asset: Asset; clip: Clip }) {
  const d = useMemo(() => {
    const peaks = asset.peaks!;
    const per = peaks.length / asset.duration;
    const a = Math.floor(clip.inPoint * per);
    const b = Math.max(a + 2, Math.ceil((clip.inPoint + clip.duration * clip.speed) * per));
    const part = peaks.slice(a, b);
    const step = Math.max(1, Math.ceil(part.length / 600));
    let path = "";
    for (let i = 0; i < part.length; i += step) {
      const h = Math.max(1, Math.min(20, part[i] * 20));
      path += `M${(i / part.length) * 1000} ${20 - h}V${20 + h}`;
    }
    return path;
  }, [asset.peaks, asset.duration, clip.inPoint, clip.duration, clip.speed]);
  return (
    <svg viewBox="0 0 1000 40" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 h-full w-full opacity-60">
      <path d={d} stroke="white" strokeWidth={1} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

const ClipView = memo(function ClipView({ clip, asset, pps, selected, onDown, onMenu }: { clip: Clip; asset?: Asset; pps: number; selected: boolean; onDown: (e: RPointerEvent, c: Clip, mode: "move" | "l" | "r") => void; onMenu: (e: React.MouseEvent, c: Clip) => void }) {
  const missing = clip.assetId && !asset;
  return (
    <div data-clip onPointerDown={(e) => onDown(e, clip, "move")} onContextMenu={(e) => onMenu(e, clip)}
      className={cn("absolute top-1 bottom-1 cursor-grab touch-none overflow-hidden rounded-md border border-white/15", COLORS[clip.type], selected && "ring-2 ring-white z-10", missing && "bg-red-900")}
      style={{ left: clip.start * pps, width: Math.max(4, clip.duration * pps),
        backgroundImage: asset?.thumb && clip.type !== "audio" ? `url(${asset.thumb})` : undefined, backgroundSize: "auto 100%" }}>
      {asset?.peaks && <Wave asset={asset} clip={clip} />}
      {clip.fadeIn > 0 && <div className="pointer-events-none absolute inset-y-0 left-0 bg-gradient-to-r from-black/80 to-transparent" style={{ width: clip.fadeIn * pps }} />}
      {clip.fadeOut > 0 && <div className="pointer-events-none absolute inset-y-0 right-0 bg-gradient-to-l from-black/80 to-transparent" style={{ width: clip.fadeOut * pps }} />}
      <span className="pointer-events-none absolute left-3 top-0.5 max-w-[calc(100%-20px)] truncate rounded bg-black/50 px-1 text-[10px]">
        {clip.transitionIn !== "none" && "◣ "}{clip.type === "text" ? clip.text : clip.name}{clip.speed !== 1 && ` · ${+clip.speed.toFixed(2)}×`}{clip.muted && " 🔇"}{missing && " (hilang)"}
      </span>
      <div onPointerDown={(e) => onDown(e, clip, "l")} className="absolute inset-y-0 left-0 w-2 cursor-ew-resize bg-white/25 hover:bg-white/70" />
      <div onPointerDown={(e) => onDown(e, clip, "r")} className="absolute inset-y-0 right-0 w-2 cursor-ew-resize bg-white/25 hover:bg-white/70" />
    </div>
  );
});

function Playhead({ pps, scroller }: { pps: number; scroller: React.RefObject<HTMLDivElement | null> }) {
  const time = usePlayhead();
  useEffect(() => {
    const el = scroller.current;
    if (!el || !engine.playing) return;
    const x = time * pps;
    if (x < el.scrollLeft || x > el.scrollLeft + el.clientWidth - HEAD - 40) el.scrollLeft = Math.max(0, x - 40);
  }, [time, pps, scroller]);
  return (
    <div className="pointer-events-none absolute bottom-0 top-0 z-20 w-px bg-red-500" style={{ left: HEAD + time * pps }}>
      <div className="sticky top-0 -ml-1.5 h-3 w-3 rounded-b-full bg-red-500" />
    </div>
  );
}

function TrackHead({ track, index }: { track: Track; index: number }) {
  const patch = (p: Partial<Track>) => store.update((x) => ({ ...x, tracks: x.tracks.map((t) => (t.id === track.id ? { ...t, ...p } : t)) }));
  const move = (d: number) => store.update((x) => {
    const tracks = [...x.tracks];
    const j = index + d;
    if (j < 0 || j >= tracks.length) return x;
    [tracks[index], tracks[j]] = [tracks[j], tracks[index]];
    return { ...x, tracks };
  });
  const ic = "cursor-pointer px-0.5 hover:text-white";
  return (
    <div className="group sticky left-0 z-30 flex shrink-0 flex-col justify-center border-r border-zinc-700 bg-zinc-900 px-2" style={{ width: HEAD }}>
      <div className="flex items-center gap-1">
        <input aria-label="Nama track" value={track.name} onChange={(e) => store.update((x) => ({ ...x, tracks: x.tracks.map((t) => (t.id === track.id ? { ...t, name: e.target.value } : t)) }), "tn" + track.id)}
          className="w-full min-w-0 bg-transparent text-[11px] font-medium" />
      </div>
      <div className="flex text-[11px] text-zinc-500">
        <button type="button" title="Bisukan" className={ic} onClick={() => patch({ muted: !track.muted })}>{track.muted ? "🔇" : "🔊"}</button>
        {track.kind === "visual" && <button type="button" title="Sembunyikan" className={ic} onClick={() => patch({ hidden: !track.hidden })}>{track.hidden ? "🚫" : "👁"}</button>}
        <button type="button" title="Kunci" className={ic} onClick={() => patch({ locked: !track.locked })}>{track.locked ? "🔒" : "🔓"}</button>
        <button type="button" title="Naikkan" className={ic} onClick={() => move(-1)}>↑</button>
        <button type="button" title="Turunkan" className={ic} onClick={() => move(1)}>↓</button>
        <button type="button" title="Hapus track" className={ic} onClick={() => {
          const n = store.get().project.clips.filter((c) => c.trackId === track.id).length;
          if (n && !confirm(`Hapus track beserta ${n} klip?`)) return;
          store.update((x) => ({ ...x, tracks: x.tracks.filter((t) => t.id !== track.id), clips: x.clips.filter((c) => c.trackId !== track.id) }));
        }}>✕</button>
      </div>
    </div>
  );
}

/** Menu klik-kanan untuk klip: aksi cepat tanpa harus hafal pintasan. */
function ClipMenu({ clip, x, y, onClose }: { clip: Clip; x: number; y: number; onClose: () => void }) {
  const act = (fn: () => void) => () => { onClose(); fn(); };
  const item = (label: string, fn: () => void, danger = false) => (
    <button type="button" onClick={act(fn)}
      className={cn("block w-full cursor-pointer px-3 py-1.5 text-left text-[11px] hover:bg-violet-600 hover:text-white", danger && "text-red-300")}>{label}</button>
  );
  return (
    <>
      <div className="fixed inset-0 z-[65]" onPointerDown={onClose} onContextMenu={(e) => { e.preventDefault(); onClose(); }} />
      <div role="menu" style={{ left: Math.min(x, window.innerWidth - 210), top: Math.min(y, window.innerHeight - 300) }}
        className="fixed z-[66] w-52 overflow-hidden rounded-lg border border-zinc-700 bg-zinc-900 py-1 shadow-2xl">
        <p className="truncate px-3 pb-1 text-[10px] text-zinc-500">{clip.type === "text" ? clip.text.slice(0, 28) : clip.name}</p>
        {item("✂ Potong di playhead", splitAtPlayhead)}
        {item("⧉ Duplikat", () => { store.select([clip.id]); duplicateSelected(); })}
        {item("⧉ Salin", () => { store.select([clip.id]); copySelected(); })}
        {clip.type === "video" && item("🔊 Pisahkan audio", () => detachAudio(clip))}
        {clip.type === "video" && item("❄ Bingkai beku 2s", () => void freezeFrame(clip))}
        <div className="my-1 h-px bg-zinc-800" />
        <p className="px-3 py-0.5 text-[10px] text-zinc-500">Kecepatan</p>
        <div className="flex gap-1 px-2 pb-1">
          {[0.5, 1, 2].map((s) => (
            <button key={s} type="button" onClick={act(() => { store.select([clip.id]); applySpeed(s); })}
              className="flex-1 cursor-pointer rounded bg-zinc-800 px-1 py-1 text-[11px] hover:bg-violet-600">{s}×</button>
          ))}
        </div>
        <div className="my-1 h-px bg-zinc-800" />
        {item("🗑 Hapus", () => { store.select([clip.id]); deleteSelected(false); }, true)}
        {item("⇆ Hapus & rapatkan", () => { store.select([clip.id]); deleteSelected(true); }, true)}
      </div>
    </>
  );
}

export default function Timeline() {
  const { project, assets, selected } = useStore();
  const [pps, setPps] = useState(40);
  const [snap, setSnap] = useState(true);
  const [menu, setMenu] = useState<{ clip: Clip; x: number; y: number } | null>(null);
  // Stabil (disimpan di ref) agar memo ClipView tetap efektif saat Timeline render ulang.
  const openMenu = useRef((e: React.MouseEvent, clip: Clip) => {
    e.preventDefault();
    e.stopPropagation();
    if (!store.get().selected.includes(clip.id)) store.select([clip.id]);
    setMenu({ clip, x: e.clientX, y: e.clientY });
  }).current;
  const scroller = useRef<HTMLDivElement>(null);
  const snapRef = useRef(snap);
  snapRef.current = snap;
  const ppsRef = useRef(pps);
  ppsRef.current = pps;
  const duration = projectDuration(project);
  const width = Math.max(duration + 15, 60) * pps;
  const zoom = (k: number) => setPps((v) => Math.min(400, Math.max(2, v * k)));

  useEffect(() => {
    const el = scroller.current!;
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      zoom(e.deltaY < 0 ? 1.15 : 1 / 1.15);
    };
    const key = (e: Event) => zoom((e as CustomEvent<number>).detail);
    const fit = () => setPps(Math.max(2, (el.clientWidth - HEAD - 30) / Math.max(1, projectDuration(store.get().project))));
    el.addEventListener("wheel", wheel, { passive: false });
    window.addEventListener("tl-zoom", key);
    window.addEventListener("tl-fit", fit);
    return () => { el.removeEventListener("wheel", wheel); window.removeEventListener("tl-zoom", key); window.removeEventListener("tl-fit", fit); };
  }, []);

  const timeAt = (clientX: number) => {
    const el = scroller.current!;
    return Math.max(0, (clientX - el.getBoundingClientRect().left - HEAD + el.scrollLeft) / ppsRef.current);
  };

  const snapTime = (t: number, exclude: Set<string>) => {
    if (!snapRef.current) return null;
    const p = store.get().project;
    let best: number | null = null;
    let dist = 8 / ppsRef.current;
    for (const x of [0, engine.time, ...p.markers, ...p.clips.filter((c) => !exclude.has(c.id)).flatMap((c) => [c.start, c.start + c.duration])]) {
      if (Math.abs(x - t) < dist) { best = x; dist = Math.abs(x - t); }
    }
    return best;
  };

  const track = (move: (e: PointerEvent) => void) => {
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  const scrub = (e: RPointerEvent) => {
    engine.pause();
    engine.seek(snapTime(timeAt(e.clientX), new Set()) ?? timeAt(e.clientX));
    track((ev) => engine.seek(timeAt(ev.clientX)));
  };

  // Stabil agar memo ClipView efektif: hanya membaca dari store dan ref.
  const onDown = useRef((e: RPointerEvent, clip: Clip, mode: "move" | "l" | "r") => {
    e.stopPropagation();
    if (e.button !== 0) return;
    const st = store.get();
    if (st.project.tracks.find((t) => t.id === clip.trackId)?.locked) return;
    const multi = e.shiftKey || e.ctrlKey || e.metaKey;
    let ids = st.selected;
    if (multi) ids = ids.includes(clip.id) ? ids.filter((i) => i !== clip.id) : [...ids, clip.id];
    else if (!ids.includes(clip.id)) ids = [clip.id];
    store.select(ids);
    if (multi) return;
    const x0 = e.clientX, y0 = e.clientY;
    const group = st.project.clips.filter((c) => (mode === "move" ? ids.includes(c.id) : c.id === clip.id));
    const exclude = new Set(group.map((c) => c.id));
    const key = `tl-${Date.now()}`;
    let moved = false;
    track((ev) => {
      if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 4) return;
      moved = true;
      let dt = (ev.clientX - x0) / ppsRef.current;
      const asset = store.get().assets.find((a) => a.id === clip.assetId);
      const timed = clip.type === "video" || clip.type === "audio";
      if (mode === "move") {
        const s = snapTime(clip.start + dt, exclude);
        const end = snapTime(clip.start + clip.duration + dt, exclude);
        if (s !== null) dt = s - clip.start;
        else if (end !== null) dt = end - clip.start - clip.duration;
        dt = Math.max(dt, -Math.min(...group.map((c) => c.start)));
        const row = (document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null)?.closest<HTMLElement>("[data-track]")?.dataset.track;
        store.update((p) => {
          const target = p.tracks.find((t) => t.id === row);
          const ok = group.length === 1 && target && !target.locked && (target.kind === "audio") === (clip.type === "audio");
          return { ...p, clips: p.clips.map((c) => {
            const o = group.find((g) => g.id === c.id);
            return o ? { ...c, start: o.start + dt, trackId: ok ? target.id : c.trackId } : c;
          }) };
        }, key);
      } else if (mode === "l") {
        const s = snapTime(clip.start + dt, exclude);
        if (s !== null) dt = s - clip.start;
        dt = Math.min(dt, clip.duration - 0.1);
        dt = Math.max(dt, -clip.start, timed ? -clip.inPoint / clip.speed : -Infinity);
        store.patchClip(clip.id, { start: clip.start + dt, duration: clip.duration - dt, inPoint: timed ? clip.inPoint + dt * clip.speed : 0 }, key);
      } else {
        const end = clip.start + clip.duration;
        let d = (snapTime(end + dt, exclude) ?? end + dt) - clip.start;
        if (timed && asset) d = Math.min(d, (asset.duration - clip.inPoint) / clip.speed);
        store.patchClip(clip.id, { duration: Math.max(0.1, d) }, key);
      }
    });
  }).current;

  const drop = (e: DragEvent, trackId: string) => {
    const a = assets.find((x) => x.id === e.dataTransfer.getData("asset"));
    if (!a) return;
    e.preventDefault();
    e.stopPropagation();
    addAssetClip(a, snapTime(timeAt(e.clientX), new Set()) ?? timeAt(e.clientX), trackId);
  };

  const step = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300].find((s) => s * pps >= 64) ?? 600;

  return (
    <div className="flex h-full min-h-0 flex-col bg-zinc-900">
      <div className="flex items-center gap-1.5 overflow-x-auto border-y border-zinc-800 px-2 py-1.5">
        <Btn title="Potong di playhead (S)" onClick={splitAtPlayhead}>✂ Potong</Btn>
        <Btn title="Hapus (Delete)" disabled={!selected.length} onClick={() => deleteSelected()}>🗑 Hapus</Btn>
        <Btn title="Hapus & rapatkan (Shift+Delete)" disabled={!selected.length} onClick={() => deleteSelected(true)}>⇆ Ripple</Btn>
        <Btn title="Duplikat (Ctrl+D)" disabled={!selected.length} onClick={duplicateSelected}>⧉ Duplikat</Btn>
        <Btn title="Penanda (M)" onClick={toggleMarker}>🚩 Penanda</Btn>
        <Btn title="Snap ke tepi" active={snap} onClick={() => setSnap(!snap)}>🧲 Snap</Btn>
        <Btn onClick={() => addTrack("visual")}>+ Lapisan</Btn>
        <Btn onClick={() => addTrack("audio")}>+ Audio</Btn>
        <div className="ml-auto flex items-center gap-1">
          <Btn title="Perkecil (-)" onClick={() => zoom(1 / 1.4)}>−</Btn>
          <Btn title="Tampilkan semua (F)" onClick={() => { setPps(Math.max(2, (scroller.current!.clientWidth - HEAD - 30) / Math.max(1, duration))); scroller.current!.scrollLeft = 0; }}>Pas</Btn>
          <Btn title="Klik kanan klip untuk menu cepat" onClick={() => toast("Klik kanan sebuah klip di timeline untuk aksi cepat")}>⋯</Btn>
          <Btn title="Perbesar (+)" onClick={() => zoom(1.4)}>+</Btn>
        </div>
      </div>
      <div ref={scroller} className="min-h-0 flex-1 overflow-auto select-none">
        <div className="relative min-h-full" style={{ width: HEAD + width }}>
          <div className="sticky top-0 z-40 flex h-6 bg-zinc-900">
            <div className="sticky left-0 z-10 shrink-0 border-r border-b border-zinc-700 bg-zinc-900" style={{ width: HEAD }} />
            <div className="relative flex-1 cursor-pointer touch-none border-b border-zinc-700" onPointerDown={scrub}>
              {Array.from({ length: Math.min(2000, Math.ceil(width / pps / step)) }, (_, i) => (
                <span key={i} className="pointer-events-none absolute bottom-0 h-full border-l border-zinc-700 pl-1 text-[10px] leading-5 text-zinc-500" style={{ left: i * step * pps }}>
                  {timecode(i * step, project.fps).slice(0, step < 1 ? 8 : 5)}
                </span>
              ))}
              {project.markers.map((m) => <span key={m} className="pointer-events-none absolute top-0 -ml-1 text-[10px]" style={{ left: m * pps }}>🚩</span>)}
            </div>
          </div>
          {project.tracks.map((t, i) => (
            <div key={t.id} className="flex border-b border-zinc-800" style={{ height: ROW }}>
              <TrackHead track={t} index={i} />
              <div data-track={t.id} className={cn("relative flex-1", t.kind === "audio" && "bg-teal-950/20", (t.hidden || t.locked) && "opacity-50")}
                onDragOver={(e) => e.preventDefault()} onDrop={(e) => drop(e, t.id)}
                onPointerDown={(e) => { if (e.target === e.currentTarget && e.pointerType === "mouse") { store.select([]); scrub(e); } }}
                onClick={(e) => { if (e.target === e.currentTarget) engine.seek(timeAt(e.clientX)); }}>
                {project.clips.filter((c) => c.trackId === t.id).map((c) => (
                  <ClipView key={c.id} clip={c} asset={assets.find((a) => a.id === c.assetId)} pps={pps} selected={selected.includes(c.id)} onDown={onDown} onMenu={openMenu} />
                ))}
              </div>
            </div>
          ))}
          <Playhead pps={pps} scroller={scroller} />
          {menu && <ClipMenu clip={menu.clip} x={menu.x} y={menu.y} onClose={() => setMenu(null)} />}
        </div>
      </div>
    </div>
  );
}
