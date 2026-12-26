import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "../actions";
import { db, type StoredProject } from "../lib/db";
import { download, safeName } from "../lib/media";
import { projectStats } from "../lib/tools";
import { newProject, normalizeProject, store } from "../store";
import { demoProject } from "../lib/demo";
import type { Project } from "../types";
import { cn } from "../utils/cn";
import { Btn, Modal } from "./ui";

const ago = (t: number) => {
  const s = Math.max(1, Math.round((Date.now() - (t || Date.now())) / 1000));
  if (s < 60) return "baru saja";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} menit lalu`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} jam lalu`;
  const d = Math.round(h / 24);
  if (d < 30) return `${d} hari lalu`;
  return new Date(t).toLocaleDateString("id-ID");
};

export default function ProjectsDialog({ current, onOpen, onClose }: { current: Project; onOpen: (p: Project) => void; onClose: () => void }) {
  const [list, setList] = useState<StoredProject[]>([]);
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  const refresh = useCallback(async () => {
    try {
      setList((await db.allProjects()).filter((p) => !q || p.name.toLowerCase().includes(q.toLowerCase())));
    } catch {
      setList([]);
    }
  }, [q]);

  useEffect(() => { void refresh(); }, [refresh]);

  const open = (p: Project) => {
    if (p.id === current.id) return toast("Proyek ini sudah terbuka");
    onOpen(p);
    onClose();
  };

  const rename = (p: StoredProject) => {
    const name = prompt("Nama proyek baru", p.name);
    if (!name?.trim()) return;
    void db.saveProject({ ...p, name: name.trim(), updatedAt: Date.now() }, p.poster);
    if (p.id === current.id) store.update((x) => ({ ...x, name: name.trim() }));
    void refresh();
  };

  const duplicate = (p: StoredProject) => {
    const copy: StoredProject = { ...p, id: Math.random().toString(36).slice(2, 10), name: `${p.name} (salinan)`, updatedAt: Date.now() };
    void db.saveProject(copy, p.poster);
    void refresh();
    toast("Proyek diduplikasi");
  };

  const remove = async (p: StoredProject) => {
    if (!confirm(`Hapus proyek "${p.name}"? Media yang dipakai proyek lain tetap aman.`)) return;
    await db.deleteProject(p.id);
    void refresh();
  };

  const exportJson = (p: StoredProject) => {
    const { poster, ...rest } = p;
    void poster;
    download(new Blob([JSON.stringify(rest, null, 2)], { type: "application/json" }), `${safeName(p.name)}.potong.json`);
  };

  const importJson = async (file: File) => {
    try {
      const data = JSON.parse(await file.text()) as Partial<Project>;
      const base = normalizeProject(data);
      const p: Project = { ...base, id: Math.random().toString(36).slice(2, 10), name: base.name || file.name.replace(/\.potong\.json$|\.json$/i, ""), updatedAt: Date.now() };
      await db.saveProject(p);
      void refresh();
      toast("Proyek diimpor ke daftar");
    } catch {
      toast("File proyek tidak valid");
    }
  };

  const create = async (name: string, template?: "demo") => {
    setBusy(true);
    const p = template === "demo" ? { ...demoProject(), name } : newProject(name);
    await db.saveProject(p);
    setBusy(false);
    open(p);
  };

  return (
    <Modal title="Proyek" onClose={onClose}>
      <div className="flex gap-1.5">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Cari proyek…" className="min-w-0 flex-1 rounded bg-zinc-800 px-2 py-1.5 text-sm" />
        <Btn onClick={() => fileRef.current?.click()}>⬆ Impor</Btn>
        <input ref={fileRef} type="file" accept=".json" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void importJson(f); e.target.value = ""; }} />
      </div>

      <div className="max-h-[52vh] space-y-2 overflow-auto pr-1">
        {!list.length && <p className="py-6 text-center text-sm text-zinc-500">Belum ada proyek tersimpan.</p>}
        {list.map((p) => {
          const st = projectStats(p);
          const active = p.id === current.id;
          return (
            <div key={p.id} className={cn("flex items-center gap-3 rounded-lg border p-2", active ? "border-violet-500 bg-violet-500/10" : "border-zinc-800 bg-zinc-800/40 hover:border-zinc-700")}>
              <button type="button" onClick={() => open(p)} className="h-14 w-24 shrink-0 cursor-pointer overflow-hidden rounded bg-black" title="Buka proyek">
                {p.poster ? <img src={p.poster} alt="" className="h-full w-full object-cover" /> : <span className="grid h-full w-full place-items-center text-xl">🎬</span>}
              </button>
              <div className="min-w-0 flex-1">
                <button type="button" onClick={() => open(p)} className="block w-full cursor-pointer truncate text-left text-sm font-medium">
                  {p.name} {active && <span className="text-[10px] text-violet-300">(terbuka)</span>}
                </button>
                <p className="truncate text-[11px] text-zinc-500">
                  {p.width}×{p.height} · {p.fps} fps · {st.clips} klip · {st.label} · {ago(p.updatedAt)}
                </p>
              </div>
              <div className="flex shrink-0 flex-col gap-1">
                <div className="flex gap-1">
                  <Btn onClick={() => open(p)} title="Buka">Buka</Btn>
                  <Btn onClick={() => rename(p)} title="Ganti nama">✎</Btn>
                  <Btn onClick={() => duplicate(p)} title="Duplikat">⧉</Btn>
                  <Btn onClick={() => exportJson(p)} title="Simpan sebagai file">⬇</Btn>
                  <Btn onClick={() => void remove(p)} title="Hapus proyek">🗑</Btn>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <div className="grid grid-cols-2 gap-2 border-t border-zinc-800 pt-3">
        <Btn active disabled={busy} className="py-2" onClick={() => void create("Proyek Tanpa Judul")}>+ Proyek baru</Btn>
        <Btn disabled={busy} className="py-2" onClick={() => void create("Demo", "demo")}>✨ Proyek demo</Btn>
      </div>
      <p className="text-[11px] text-zinc-500">Semua proyek disimpan di browser ini (IndexedDB). Media hanya dirujuk, bukan disalin — gunakan “Simpan sebagai file” untuk cadangan.</p>
    </Modal>
  );
}
