import { useEffect, useMemo, useRef, useState } from "react";
import type { Command } from "../lib/tools";
import { cn } from "../utils/cn";

/** Skor pencocokan sederhana: awalan > substring > tiap kata. */
function score(cmd: Command, q: string) {
  const hay = `${cmd.group} ${cmd.label} ${cmd.hint ?? ""}`.toLowerCase();
  if (!q) return 1;
  if (hay.startsWith(q)) return 100;
  const i = hay.indexOf(q);
  if (i >= 0) return 60 - Math.min(30, i);
  const words = q.split(/\s+/).filter(Boolean);
  if (words.length > 1 && words.every((w) => hay.includes(w))) return 40;
  // Subsequence: semua huruf kueri muncul berurutan (mis. "ptng" → "potong").
  let qi = 0;
  for (const ch of hay) { if (ch === q[qi]) qi++; if (qi === q.length) break; }
  return qi === q.length ? 12 : 0;
}

export default function CommandPalette({ commands, onClose }: { commands: Command[]; onClose: () => void }) {
  const [q, setQ] = useState("");
  const [i, setI] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const results = useMemo(() => commands.map((c) => ({ c, s: score(c, q.toLowerCase()) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s).slice(0, 40).map((x) => x.c), [commands, q]);

  useEffect(() => setI(0), [q]);
  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>(`[data-idx="${i}"]`);
    el?.scrollIntoView({ block: "nearest" });
  }, [i]);

  const run = (c: Command) => {
    onClose();
    // Tunggu overlay hilang agar fokus/keyboard tidak tersangkut di dialog.
    setTimeout(() => c.run(), 0);
  };

  const key = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown" || (e.key === "n" && e.ctrlKey)) { e.preventDefault(); setI((v) => Math.min(results.length - 1, v + 1)); }
    else if (e.key === "ArrowUp" || (e.key === "p" && e.ctrlKey)) { e.preventDefault(); setI((v) => Math.max(0, v - 1)); }
    else if (e.key === "Enter") { e.preventDefault(); if (results[i]) run(results[i]); }
    else if (e.key === "Escape") { e.preventDefault(); onClose(); }
  };

  let lastGroup = "";
  return (
    <div className="fixed inset-0 z-[70] bg-black/60 p-4 pt-[12vh]" onClick={onClose}>
      <div role="dialog" aria-label="Bilah perintah" onClick={(e) => e.stopPropagation()}
        className="mx-auto flex max-h-[60vh] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-zinc-700 bg-zinc-900 shadow-2xl">
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={key} placeholder="Ketik perintah… (mis. potong, ekspor, format)"
          className="border-b border-zinc-800 bg-transparent px-4 py-3 text-sm outline-none placeholder:text-zinc-600" />
        <div ref={listRef} className="min-h-0 flex-1 overflow-auto p-1.5">
          {!results.length && <p className="py-6 text-center text-sm text-zinc-500">Tidak ada perintah yang cocok.</p>}
          {results.map((c, idx) => {
            const head = c.group !== lastGroup;
            lastGroup = c.group;
            return (
              <div key={c.id}>
                {head && <p className="px-2 pt-2 pb-1 text-[10px] font-semibold uppercase tracking-wide text-zinc-600">{c.group}</p>}
                <button type="button" data-idx={idx}
                  onMouseEnter={() => setI(idx)}
                  onClick={() => run(c)}
                  className={cn("flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm", idx === i ? "bg-violet-600 text-white" : "text-zinc-300")}>
                  <span className="min-w-0 flex-1 truncate">{c.label}</span>
                  {c.hint && <span className={cn("shrink-0 rounded bg-black/30 px-1.5 py-0.5 text-[10px]", idx === i ? "text-white/80" : "text-zinc-500")}>{c.hint}</span>}
                </button>
              </div>
            );
          })}
        </div>
        <p className="border-t border-zinc-800 px-3 py-1.5 text-[10px] text-zinc-500">↑↓ pilih · Enter jalankan · Esc tutup</p>
      </div>
    </div>
  );
}
