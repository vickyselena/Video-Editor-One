import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowDownToLine,
  CircleCheck,
  Film,
  FileJson,
  ImageIcon,
  Link2,
  ListChecks,
  Loader2,
  Music,
  PencilLine,
  Trash2,
} from "lucide-react";
import { toast } from "../actions";
import { db } from "../lib/db";
import { importLink, prettySize, type LinkProgress } from "../lib/media";
import { classify, explainError, extractLinks, KIND_LABEL, linkName, normalizeLink, type LinkKind } from "../lib/link";
import { normalizeProject } from "../store";
import type { Project } from "../types";
import { cn } from "../utils/cn";
import { Btn, Modal } from "./ui";

type Status = "antre" | "proses" | "selesai" | "gagal";

interface Row {
  key: string;
  url: string;
  kind: LinkKind;
  label: string;
  host: string;
  note?: string;
  status: Status;
  phase?: string;
  received: number;
  total: number;
  error?: string;
  mode?: "unduhan" | "putar";
}

const HISTORY_KEY = "potong.link-recent";
const ICON: Record<LinkKind, typeof Film> = { video: Film, audio: Music, image: ImageIcon, json: FileJson, unknown: AlertTriangle };

const toRows = (text: string, prev: Row[]): Row[] =>
  extractLinks(text).map((raw) => {
    const old = prev.find((r) => r.url === normalizeLink(raw).url);
    if (old) return old;
    const { url, note, host } = normalizeLink(raw);
    const kind = classify(url);
    return { key: url, url, kind, label: linkName(url), host, note, status: "antre", received: 0, total: 0 };
  });

/** Ambil berkas .potong.json dari tautan lalu buka sebagai proyek. */
async function openProjectFromLink(url: string) {
  const res = await fetch(url, { mode: "cors", credentials: "omit" });
  if (!res.ok) throw new Error(`Server membalas ${res.status}`);
  const text = await res.text();
  if (text.trimStart().startsWith("<")) throw new Error("Tautan mengembalikan halaman HTML, bukan berkas proyek JSON");
  const p = normalizeProject(JSON.parse(text) as Partial<Project>);
  await db.saveProject(p).catch(() => {});
  window.dispatchEvent(new CustomEvent<Project>("open-project", { detail: p }));
  return p;
}

export default function LinkDialog({ onClose, initial = "" }: { onClose: () => void; initial?: string }) {
  const [text, setText] = useState(initial);
  const [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(HISTORY_KEY) ?? "[]") as string[];
    } catch {
      return [];
    }
  });
  const abort = useRef<AbortController | null>(null);
  const boxRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    boxRef.current?.focus();
    return () => abort.current?.abort();
  }, []);

  useEffect(() => {
    setRows((prev) => (busy ? prev : toRows(text, prev)));
  }, [text, busy]);

  const detected = useMemo(() => rows.length, [rows]);
  const pending = rows.filter((r) => r.status === "antre" || r.status === "gagal").length;

  const patch = (key: string, p: Partial<Row>) => setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...p } : r)));

  const onProgress = (key: string) => (pr: LinkProgress) =>
    patch(key, {
      status: "proses",
      phase: pr.phase === "mengunduh" ? "Mengunduh" : pr.phase === "memeriksa" ? "Memeriksa media" : pr.phase === "memutar langsung" ? "Diputar langsung" : "Menyiapkan",
      received: pr.received,
      total: pr.total,
      error: pr.phase === "memutar langsung" ? "Tanpa CORS dari server — media dialirkan langsung, simpan lokal dulu untuk ekspor presisi." : undefined,
    });

  async function start() {
    const list = rows.filter((r) => r.status === "antre" || r.status === "gagal");
    if (!list.length) return void toast("Belum ada tautan yang siap");
    setBusy(true);
    abort.current = new AbortController();
    let ok = 0;
    let streamed = 0;
    let failed = 0;

    for (const row of list) {
      patch(row.key, { status: "proses", phase: "Menyiapkan", error: undefined, received: 0, total: 0 });
      try {
        if (row.kind === "json") {
          const p = await openProjectFromLink(row.url);
          patch(row.key, { status: "selesai", phase: `Proyek "${p.name}" dibuka` });
          ok += 1;
          continue;
        }
        const out = await importLink(row.url, onProgress(row.key), abort.current.signal);
        if (out.mode === "putar") streamed += 1;
        ok += 1;
        patch(row.key, {
          status: "selesai",
          mode: out.mode,
          phase: out.mode === "putar" ? "Diputar langsung dari tautan" : `Selesai diunduh · ${prettySize(out.asset.blob.size)}`,
          error: out.mode === "putar" ? "Ekspor akurat & mix offline perlu salinan lokal — klik ⬇ pada kartunya." : undefined,
          received: out.asset.blob.size,
          total: out.asset.blob.size || 1,
        });
      } catch (e) {
        if (abort.current?.signal.aborted) {
          patch(row.key, { status: "antre", phase: undefined });
          break;
        }
        failed += 1;
        patch(row.key, { status: "gagal", error: explainError(e), phase: undefined });
      }
    }

    setBusy(false);
    abort.current = null;
    if (ok) {
      const kept = list.filter((r) => r.kind !== "json").map((r) => r.url);
      setHistory((h) => {
        const next = [...new Set([...kept, ...h])].slice(0, 8);
        localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
        return next;
      });
      toast(`${ok} media dari tautan masuk${streamed ? ` · ${streamed} diputar langsung` : ""}${failed ? ` · ${failed} gagal` : ""}`);
    } else if (failed) {
      toast(`${failed} tautan gagal — lihat alasannya di daftar`);
    }
  }

  function stop() {
    abort.current?.abort();
    setBusy(false);
  }

  const reset = (key: string) => patch(key, { status: "antre", error: undefined, phase: undefined, received: 0, total: 0 });

  return (
    <Modal title="Impor dari tautan" onClose={onClose} width="max-w-xl" closeOnEsc={!busy}>
      <label className="block text-[11px] font-semibold uppercase tracking-wide text-zinc-500">
        Tempel satu atau beberapa tautan berkas
      </label>
      <div className="relative">
        <textarea
          ref={boxRef}
          value={text}
          readOnly={busy}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              void start();
            }
          }}
          rows={3}
          spellCheck={false}
          placeholder={"https://contoh.com/klip.mp4\nhttps://raw.githubusercontent.com/…/musik.mp3"}
          className="w-full resize-y rounded-lg border border-zinc-700 bg-zinc-950 p-3 font-mono text-xs leading-relaxed text-zinc-100 outline-none placeholder:text-zinc-600 focus:border-violet-500 focus:ring-2 focus:ring-violet-500/25"
        />
        <span className="pointer-events-none absolute bottom-2 right-3 text-[10px] text-zinc-600">Ctrl/⌘ + Enter untuk mulai</span>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-[11px] text-zinc-400">
        <Btn onClick={async () => {
          try {
            const t = await navigator.clipboard.readText();
            if (!t.trim()) return toast("Papan klip kosong");
            setText((v) => (v.trim() ? `${v.trim()}\n${t.trim()}` : t.trim()));
          } catch {
            toast("Browser menolak akses papan klip — tempel manual (Ctrl+V)");
          }
        }}>
          <Link2 className="h-3.5 w-3.5" /> Ambil dari papan klip
        </Btn>
        <Btn onClick={() => { setText(""); setRows([]); }} disabled={busy}>
          <Trash2 className="h-3.5 w-3.5" /> Bersihkan
        </Btn>
        <span className="ml-auto inline-flex items-center gap-1">
          <ListChecks className="h-3.5 w-3.5" /> {detected} tautan terdeteksi
        </span>
      </div>

      {rows.length > 0 && (
        <ul className="max-h-64 space-y-2 overflow-auto rounded-lg border border-zinc-800 bg-zinc-950/60 p-2">
          {rows.map((r) => {
            const Icon = ICON[r.kind];
            const pct = r.total > 0 ? Math.min(100, Math.round((r.received / r.total) * 100)) : 0;
            return (
              <li key={r.key} className={cn("rounded-md border p-2.5 transition-colors", r.status === "gagal" ? "border-rose-500/40 bg-rose-500/5" : r.status === "selesai" ? "border-emerald-500/30 bg-emerald-500/5" : "border-zinc-800 bg-zinc-900/60")}>
                <div className="flex items-start gap-2.5">
                  <span className={cn("mt-0.5 shrink-0 rounded-md p-1.5", r.kind === "unknown" ? "bg-amber-500/15 text-amber-300" : "bg-violet-500/15 text-violet-300")}>
                    <Icon className="h-4 w-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <p className="truncate text-xs font-semibold text-zinc-100" title={r.label}>{r.label}</p>
                      <span className="shrink-0 rounded bg-zinc-800 px-1.5 py-0.5 text-[9px] uppercase tracking-wide text-zinc-400">{KIND_LABEL[r.kind]}</span>
                    </div>
                    <p className="truncate text-[10px] text-zinc-500" title={r.url}>{r.host}</p>
                    {r.note && <p className="mt-1 text-[10px] text-sky-300">↪ {r.note}</p>}
                    {r.kind === "unknown" && (
                      <p className="mt-1 text-[10px] text-amber-300">Ekstensi tidak dikenal — akan dicoba lewat tipe konten server.</p>
                    )}

                    {r.status === "proses" && (
                      <div className="mt-2">
                        <div className="h-1.5 overflow-hidden rounded-full bg-zinc-800">
                          <div className={cn("h-full rounded-full transition-[width] duration-300", r.total ? "bg-gradient-to-r from-violet-500 to-fuchsia-500" : "w-2/5 animate-pulse bg-violet-500/60")} style={{ width: r.total ? `${pct}%` : "40%" }} />
                        </div>
                        <p className="mt-1 flex items-center gap-1 text-[10px] text-zinc-400">
                          <Loader2 className="h-3 w-3 animate-spin" /> {r.phase}
                          {r.total > 0 && <span className="ml-auto tabular-nums">{prettySize(r.received)} / {prettySize(r.total)} · {pct}%</span>}
                        </p>
                      </div>
                    )}
                    {r.status === "selesai" && (
                      <p className="mt-1 flex items-center gap-1 text-[10px] text-emerald-300">
                        <CircleCheck className="h-3 w-3" /> {r.phase}
                        {r.mode === "putar" && <PencilLine className="ml-1 h-3 w-3" />}
                      </p>
                    )}
                    {r.status === "gagal" && <p className="mt-1 text-[10px] text-rose-300">⚠ {r.error}</p>}
                    {r.status !== "antre" && !busy && (
                      <button type="button" onClick={() => reset(r.key)} className="mt-1 text-[10px] text-zinc-500 underline-offset-2 hover:text-violet-300 hover:underline">coba lagi</button>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {!!history.length && !busy && (
        <section>
          <h3 className="mb-1.5 text-[11px] font-semibold text-zinc-400">Tautan terakhir</h3>
          <div className="flex flex-wrap gap-1.5">
            {history.map((h) => (
              <button key={h} type="button" title={h} onClick={() => setText((v) => (v.trim() ? `${v.trim()}\n${h}` : h))}
                className="max-w-[16rem] cursor-pointer truncate rounded-full border border-zinc-700 bg-zinc-800/70 px-2.5 py-1 text-[10px] text-zinc-300 transition-colors hover:border-violet-500 hover:bg-violet-500/15 hover:text-violet-200">
                {linkName(h)}
              </button>
            ))}
          </div>
        </section>
      )}

      <div className="rounded-lg border border-zinc-800 bg-zinc-900/70 p-3 text-[10px] leading-relaxed text-zinc-400">
        <p className="mb-1 font-semibold text-zinc-300">Cara kerjanya</p>
        <ul className="space-y-1">
          <li>1. Berkas diunduh langsung oleh browser ke memori — tidak lewat server perantara.</li>
          <li>2. Tautan berbagi Dropbox, Google Drive, dan GitHub otomatis diubah ke berkas langsung.</li>
          <li>3. Bila server tidak mengirim header CORS, media tetap masuk dalam mode <b className="text-zinc-200">putar langsung</b>; gunakan tombol ⬇ pada kartunya untuk menyimpan salinan lokal.</li>
          <li>4. Tautan <code className="rounded bg-zinc-800 px-1">.potong.json</code> dibuka sebagai proyek baru.</li>
        </ul>
      </div>

      <div className="flex items-center gap-2 pt-1">
        {busy ? (
          <Btn onClick={stop} className="border border-rose-500/40 text-rose-200">✕ Batalkan</Btn>
        ) : (
          <Btn active onClick={start} disabled={!pending}>
            <ArrowDownToLine className="h-3.5 w-3.5" /> {pending ? `Impor ${pending} tautan` : "Tidak ada yang diimpor"}
          </Btn>
        )}
        <span className="text-[11px] text-zinc-500">Format: mp4, webm, mov, mp3, wav, ogg, m4a, png, jpg, webp, gif, json</span>
      </div>
    </Modal>
  );
}
