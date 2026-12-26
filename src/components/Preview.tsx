import { useEffect, useRef, useState, type PointerEvent } from "react";
import { addAssetClip, jumpEdge } from "../actions";
import { engine, isActive } from "../lib/engine";
import { download, safeName } from "../lib/media";
import { projectDuration, store, useStore } from "../store";
import { Btn, timecode, usePlayhead, usePlaying } from "./ui";

function Transport() {
  const { project } = useStore();
  const time = usePlayhead();
  const playing = usePlaying();
  const [loop, setLoop] = useState(false);
  const step = (d: number) => { engine.pause(); engine.seek(engine.time + d / project.fps); };
  return (
    <div className="flex flex-wrap items-center justify-center gap-1.5 border-t border-zinc-800 px-2 py-2">
      <span className="mr-2 font-mono text-xs tabular-nums text-violet-300">{timecode(time, project.fps)} <span className="text-zinc-500">/ {timecode(projectDuration(project), project.fps)}</span></span>
      <Btn title="Ke awal (Home)" onClick={() => engine.seek(0)}>⏮</Btn>
      <Btn title="Tepi sebelumnya (↑)" onClick={() => jumpEdge(-1)}>⇤</Btn>
      <Btn title="Mundur 1 frame (←)" onClick={() => step(-1)}>‹</Btn>
      <Btn title="Putar/Jeda (Spasi)" active onClick={() => engine.toggle()} className="w-14 text-sm">{playing ? "❚❚" : "▶"}</Btn>
      <Btn title="Maju 1 frame (→)" onClick={() => step(1)}>›</Btn>
      <Btn title="Tepi berikutnya (↓)" onClick={() => jumpEdge(1)}>⇥</Btn>
      <Btn title="Ke akhir (End)" onClick={() => engine.seek(projectDuration(project))}>⏭</Btn>
      <Btn title="Ulangi" active={loop} onClick={() => { engine.loop = !loop; setLoop(!loop); }}>🔁</Btn>
      <Btn title="Simpan frame sebagai PNG" onClick={async () => { const b = await engine.snapshot(); if (b) download(b, `${safeName(project.name)}_frame.png`); }}>📷</Btn>
      <Btn title="Layar penuh" onClick={() => document.getElementById("stage")?.requestFullscreen?.()}>⛶</Btn>
      <input type="range" aria-label="Volume utama" title="Volume utama" min={0} max={1} step={0.05} value={project.masterVolume}
        onChange={(e) => store.update((p) => ({ ...p, masterVolume: Number(e.target.value) }), "master")} className="w-20 accent-violet-500" />
    </div>
  );
}

export default function Preview() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 320, h: 180 });
  const { project } = useStore();
  const drag = useRef<{ id: string; x: number; y: number; cx: number; cy: number; scale: number; resize: boolean; dist: number; key: string } | null>(null);

  useEffect(() => engine.attach(canvasRef.current!, overlayRef.current!), []);

  useEffect(() => {
    const el = boxRef.current!;
    const fit = () => {
      const k = Math.min((el.clientWidth - 16) / project.width, (el.clientHeight - 16) / project.height);
      setSize({ w: Math.max(1, project.width * k), h: Math.max(1, project.height * k) });
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [project.width, project.height]);

  const point = (e: PointerEvent) => {
    const r = overlayRef.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * project.width, y: ((e.clientY - r.top) / r.height) * project.height };
  };

  const down = (e: PointerEvent<HTMLCanvasElement>) => {
    engine.pause();
    const pt = point(e);
    const { selected } = store.get();
    const hits = [];
    for (const t of project.tracks) {
      if (t.hidden || t.locked) continue;
      for (const c of [...project.clips].reverse()) {
        if (c.trackId !== t.id || !isActive(c, engine.time)) continue;
        const b = engine.getBox(c, project);
        if (!b) continue;
        const a = (-b.rot * Math.PI) / 180;
        const dx = pt.x - b.cx, dy = pt.y - b.cy;
        const lx = dx * Math.cos(a) - dy * Math.sin(a), ly = dx * Math.sin(a) + dy * Math.cos(a);
        const pad = project.width / 60;
        const inside = Math.abs(lx) <= b.w / 2 + pad && Math.abs(ly) <= b.h / 2 + pad;
        const corner = selected.includes(c.id) && Math.abs(Math.abs(lx) - b.w / 2) < pad && Math.abs(Math.abs(ly) - b.h / 2) < pad;
        if (inside) hits.push({ c, b, corner });
      }
    }
    // Klip yang sudah terpilih diprioritaskan agar bisa digeser walau tertutup.
    const hit = hits.find((h) => selected.includes(h.c.id)) ?? hits[0];
    if (!hit) return store.select([]);
    store.select([hit.c.id]);
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { id: hit.c.id, x: pt.x, y: pt.y, cx: hit.c.x, cy: hit.c.y, scale: hit.c.scale, resize: hit.corner, dist: Math.hypot(pt.x - hit.b.cx, pt.y - hit.b.cy) || 1, key: `canvas-${Date.now()}` };
  };

  const move = (e: PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const pt = point(e);
    if (d.resize) {
      const dist = Math.hypot(pt.x - (project.width / 2 + d.cx), pt.y - (project.height / 2 + d.cy));
      store.patchClip(d.id, { scale: Math.max(0.05, (d.scale * dist) / d.dist) }, d.key);
      return;
    }
    let x = d.cx + pt.x - d.x, y = d.cy + pt.y - d.y;
    if (Math.abs(x) < project.width * 0.012) x = 0;
    if (Math.abs(y) < project.height * 0.012) y = 0;
    if (x !== d.cx || y !== d.cy) store.patchClip(d.id, { x: Math.round(x), y: Math.round(y) }, d.key);
  };

  return (
    <div id="stage" className="flex h-full min-h-0 min-w-0 flex-col bg-zinc-950"
      onDragOver={(e) => { if (e.dataTransfer.types.includes("asset")) e.preventDefault(); }}
      onDrop={(e) => {
        const id = e.dataTransfer.getData("asset");
        const a = store.get().assets.find((x) => x.id === id);
        if (!a) return;
        e.preventDefault();
        e.stopPropagation();
        addAssetClip(a, engine.time);
      }}>
      <div ref={boxRef} className="relative grid min-h-0 flex-1 place-items-center overflow-hidden">
        <div className="absolute shadow-2xl ring-1 ring-zinc-800" style={{ width: size.w, height: size.h }}>
          <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />
          <canvas ref={overlayRef} className="absolute inset-0 h-full w-full cursor-move touch-none"
            onPointerDown={down} onPointerMove={move} onPointerUp={() => (drag.current = null)} onPointerCancel={() => (drag.current = null)} />
        </div>
        {!project.clips.length && <p className="pointer-events-none relative px-6 text-center text-sm text-zinc-500">Impor media lalu tambahkan ke timeline,<br />atau klik “Demo” di atas untuk mencoba.</p>}
      </div>
      <Transport />
    </div>
  );
}
