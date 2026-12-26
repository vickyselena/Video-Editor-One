import { useEffect, useState } from "react";
import { deleteSelected, duplicateSelected, splitAtPlayhead } from "../actions";
import { db } from "../lib/db";
import { fmtBytes, projectStats } from "../lib/tools";
import { store, useStore } from "../store";
import { Btn, usePlayhead, usePlaying } from "./ui";

export default function StatusBar({ saved }: { saved: string }) {
  const { project, selected, canUndo, canRedo } = useStore();
  const time = usePlayhead();
  const playing = usePlaying();
  const [usage, setUsage] = useState<number | null>(null);
  const st = projectStats(project);

  useEffect(() => {
    let live = true;
    const load = () => void db.usage().then((n) => live && setUsage(n)).catch(() => {});
    load();
    const t = setInterval(load, 20000);
    return () => { live = false; clearInterval(t); };
  }, []);

  const sel = project.clips.filter((c) => selected.includes(c.id));
  const fps = project.fps;
  const drop = fps ? (time % 1) * fps : 0;

  return (
    <div className="flex shrink-0 items-center gap-2 overflow-x-auto border-b border-zinc-800 bg-zinc-900/80 px-2 py-1 text-[10px] text-zinc-500">
      <span className="shrink-0 font-mono text-violet-300">{time.toFixed(2)}s · f{Math.floor(drop)}/{fps}</span>
      <span className="shrink-0">{project.width}×{project.height}</span>
      <span className="shrink-0">{fps} fps</span>
      <span className="shrink-0">⏱ {st.label}</span>
      <span className="shrink-0">🎞 {st.clips} klip ({st.visuals} visual · {st.audio} audio · {st.texts} teks)</span>
      <span className="shrink-0">☰ {st.tracks} track</span>
      {project.markers.length > 0 && <span className="shrink-0">🚩 {project.markers.length}</span>}

      <span className="mx-1 h-3 w-px shrink-0 bg-zinc-800" />

      {sel.length > 0 && (
        <>
          <span className="shrink-0 text-zinc-300">{sel.length} terpilih</span>
          <Btn className="px-1.5 py-0.5 text-[10px]" onClick={splitAtPlayhead} title="Potong di playhead (S)">✂</Btn>
          <Btn className="px-1.5 py-0.5 text-[10px]" onClick={duplicateSelected} title="Duplikat (Ctrl+D)">⧉</Btn>
          <Btn className="px-1.5 py-0.5 text-[10px]" onClick={() => deleteSelected(false)} title="Hapus (Del)">🗑</Btn>
          <span className="h-3 w-px shrink-0 bg-zinc-800" />
        </>
      )}

      <span className="ml-auto" />
      <button type="button" title="Undo (Ctrl+Z)" onClick={() => store.undo()} className="shrink-0 cursor-pointer hover:text-zinc-200">{canUndo ? "↶ bisa undo" : "↶"}</button>
      <button type="button" title="Redo (Ctrl+Y)" onClick={() => store.redo()} className="shrink-0 cursor-pointer hover:text-zinc-200">{canRedo ? "↷ bisa redo" : "↷"}</button>
      <span className="h-3 w-px shrink-0 bg-zinc-800" />
      <span className="shrink-0" title={playing ? "Sedang memutar" : "Jeda"}>{playing ? "▶ putar" : "❚❚ jeda"}</span>
      <span className="shrink-0">{saved}</span>
      {usage !== null && <span className="shrink-0" title="Perkiraan media tersimpan di perangkat">💾 {fmtBytes(usage)}</span>}
    </div>
  );
}
