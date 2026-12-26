import { useEffect, useRef, useSyncExternalStore, type ReactNode } from "react";
import { engine } from "../lib/engine";
import { cn } from "../utils/cn";

export const usePlayhead = () => useSyncExternalStore(engine.subscribe, () => engine.time);
export const usePlaying = () => useSyncExternalStore(engine.subscribe, () => engine.playing);

export const timecode = (t: number, fps = 30) => {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(Math.floor(t / 60))}:${p(Math.floor(t % 60))}:${p(Math.floor((t % 1) * fps))}`;
};

export function Btn({ children, onClick, title, active, disabled, className }: { children: ReactNode; onClick?: () => void; title?: string; active?: boolean; disabled?: boolean; className?: string }) {
  return (
    <button type="button" title={title} aria-label={title} disabled={disabled} onClick={onClick}
      className={cn("inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium text-zinc-200 bg-zinc-800 hover:bg-zinc-700 disabled:opacity-35 disabled:pointer-events-none cursor-pointer", active && "bg-violet-600 hover:bg-violet-500 text-white", className)}>
      {children}
    </button>
  );
}

export function Slider({ label, value, min, max, step = 1, onChange, unit = "" }: { label: string; value: number; min: number; max: number; step?: number; unit?: string; onChange: (v: number) => void }) {
  return (
    <label className="grid grid-cols-[76px_1fr_54px] items-center gap-2 text-[11px] text-zinc-400">
      <span className="truncate">{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className="w-full accent-violet-500" />
      <input type="number" step={step} value={Math.round(value * 100) / 100} title={`${label} ${unit}`}
        onChange={(e) => e.target.value !== "" && onChange(Number(e.target.value))}
        className="w-full rounded bg-zinc-800 px-1 py-0.5 text-right text-zinc-200" />
    </label>
  );
}

export function Select<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <label className="grid grid-cols-[76px_1fr] items-center gap-2 text-[11px] text-zinc-400">
      <span>{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value as T)} className="rounded bg-zinc-800 px-2 py-1 text-zinc-200">
        {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </label>
  );
}

export function Color({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="grid grid-cols-[76px_1fr] items-center gap-2 text-[11px] text-zinc-400">
      <span>{label}</span>
      <input type="color" value={value || "#000000"} onChange={(e) => onChange(e.target.value)} className="h-6 w-12 cursor-pointer rounded bg-transparent" />
    </label>
  );
}

export function Modal({ title, onClose, children, closeOnEsc = true, width = "max-w-md" }: { title: string; onClose: () => void; children: ReactNode; closeOnEsc?: boolean; width?: string }) {
  const close = useRef(onClose);
  close.current = onClose;
  const esc = useRef(closeOnEsc);
  esc.current = closeOnEsc;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !esc.current) return;
      e.preventDefault();
      close.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return (
    <div className="fixed inset-0 z-50 overflow-auto bg-black/70 p-4" onPointerDown={(e) => { if (e.target === e.currentTarget && closeOnEsc) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label={title} className={cn("mx-auto my-[6vh] max-h-[88vh] w-full overflow-auto rounded-xl border border-zinc-700 bg-zinc-900 p-5 shadow-2xl", width)}>
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-base font-semibold">{title}</h2>
          <Btn onClick={onClose} title="Tutup (Esc)">✕</Btn>
        </div>
        <div className="space-y-3">{children}</div>
      </div>
    </div>
  );
}
