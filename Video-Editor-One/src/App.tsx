import { useEffect, useMemo, useRef, useState } from "react";
import { copySelected, deleteSelected, duplicateSelected, importFiles, jumpEdge, paste, splitAtPlayhead, toast, toggleMarker } from "./actions";
import CommandPalette from "./components/CommandPalette";
import { ExportDialog, HelpDialog, RecordDialog } from "./components/Dialogs";
import Inspector from "./components/Inspector";
import LinkDialog from "./components/LinkDialog";
import MediaPanel from "./components/MediaPanel";
import Preview from "./components/Preview";
import ProjectsDialog from "./components/ProjectsDialog";
import SmartTools from "./components/SmartTools";
import StatusBar from "./components/StatusBar";
import Timeline from "./components/Timeline";
import { Btn } from "./components/ui";
import { db } from "./lib/db";
import { demoProject } from "./lib/demo";
import { engine } from "./lib/engine";
import { download, restoreAssets, safeName } from "./lib/media";
import { extractLinks } from "./lib/link";
import { applyLayout, applySpeed, autoDuck, autoFades, autoReframe, closeGaps, FORMATS, LAYOUTS, normalizeAudio, removeSilence, setFormat, splitAtMarkers, type Command } from "./lib/tools";
import { newProject, normalizeProject, projectDuration, store, useStore } from "./store";
import type { Project } from "./types";
import { cn } from "./utils/cn";

type DialogKind = "export" | "record" | "help" | "projects" | "tools" | "palette" | "link" | null;

export default function App() {
  const { project, canUndo, canRedo } = useStore();
  const [dialog, setDialog] = useState<DialogKind>(null);
  const [panel, setPanel] = useState<"media" | "inspector" | null>(null);
  const [message, setMessage] = useState("");
  const [linkSeed, setLinkSeed] = useState("");
  const [ready, setReady] = useState(false);
  const [saved, setSaved] = useState("");
  const [tlHeight, setTlHeight] = useState(290);
  const projectInput = useRef<HTMLInputElement>(null);
  const dialogRef = useRef(dialog);
  dialogRef.current = dialog;

  /* ------------------------------------------------------ muat proyek awal */
  useEffect(() => {
    (async () => {
      try {
        let list = await db.allProjects();
        // Migrasi simpanan versi lama (satu proyek "current").
        if (!list.length) {
          const legacy = await db.loadLegacy();
          if (legacy) {
            const p = normalizeProject(legacy);
            await db.saveProject(p);
            await db.clearLegacy();
            list = [p];
          }
        }
        if (list[0]) store.load(normalizeProject(list[0]));
        await restoreAssets();
        // Kunjungan pertama: siapkan proyek contoh agar tidak mulai dari nol.
        if (!list.length) {
          const demo = demoProject();
          await db.saveProject(demo);
          store.load(demo);
          toast("Selamat datang! Proyek contoh dimuat — coba tombol ✨ Pintar atau Ctrl+K");
        }
      } catch (e) {
        console.warn("Gagal memuat simpanan", e);
      }
      setReady(true);
    })();
    let timer = 0;
    const onToast = (e: Event) => {
      setMessage((e as CustomEvent<string>).detail);
      clearTimeout(timer);
      timer = window.setTimeout(() => setMessage(""), 3500);
    };
    window.addEventListener("toast", onToast);
    return () => window.removeEventListener("toast", onToast);
  }, []);

  /* ------------------------------------------------------------ autosimpan */
  useEffect(() => {
    if (!ready) return;
    setSaved("Menyimpan…");
    const t = setTimeout(() => {
      const poster = project.clips.length ? engine.poster() : undefined;
      db.saveProject(project, poster).then(() => setSaved("✓ Tersimpan"), () => setSaved("Gagal menyimpan"));
    }, 700);
    return () => clearTimeout(t);
  }, [project, ready]);

  /* ------------------------------------- dialog tautan + proyek dari berkas link */
  useEffect(() => {
    const openLink = () => {
      engine.pause();
      setDialog("link");
    };
    const fromLink = (e: Event) => openProjectData((e as CustomEvent<Project>).detail);
    window.addEventListener("link-dialog", openLink);
    window.addEventListener("open-project", fromLink);
    return () => {
      window.removeEventListener("link-dialog", openLink);
      window.removeEventListener("open-project", fromLink);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* -------------------------------------------------------- pintasan keyboard */
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const el = e.target as HTMLInputElement;
      if (el.tagName === "TEXTAREA" || el.tagName === "SELECT" || (el.tagName === "INPUT" && el.type !== "range")) {
        if (e.key === "Escape" && dialogRef.current !== "palette") el.blur();
        return;
      }
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (mod && k === "k") { e.preventDefault(); setDialog((d) => (d === "palette" ? null : "palette")); return; }
      if (dialogRef.current && dialogRef.current !== "palette") return;
      const fps = store.get().project.fps;
      const actions: Record<string, () => void> = mod
        ? {
            z: () => (e.shiftKey ? store.redo() : store.undo()),
            y: () => store.redo(),
            c: copySelected,
            v: () => paste(),
            d: duplicateSelected,
            a: () => store.select(store.get().project.clips.map((c) => c.id)),
            k: () => setDialog("palette"),
            o: () => setDialog("link"),
          }
        : {
            " ": () => engine.toggle(),
            s: splitAtPlayhead,
            delete: () => deleteSelected(e.shiftKey),
            backspace: () => deleteSelected(e.shiftKey),
            arrowleft: () => engine.seek(engine.time - (e.shiftKey ? 1 : 1 / fps)),
            arrowright: () => engine.seek(engine.time + (e.shiftKey ? 1 : 1 / fps)),
            arrowup: () => jumpEdge(-1),
            arrowdown: () => jumpEdge(1),
            home: () => engine.seek(0),
            end: () => engine.seek(projectDuration(store.get().project)),
            m: toggleMarker,
            f: () => window.dispatchEvent(new CustomEvent("tl-fit")),
            "+": () => window.dispatchEvent(new CustomEvent("tl-zoom", { detail: 1.3 })),
            "=": () => window.dispatchEvent(new CustomEvent("tl-zoom", { detail: 1.3 })),
            "-": () => window.dispatchEvent(new CustomEvent("tl-zoom", { detail: 1 / 1.3 })),
            escape: () => store.select([]),
            "?": () => setDialog("help"),
          };
      if (actions[k]) {
        e.preventDefault();
        if (el.tagName === "BUTTON") el.blur();
        actions[k]();
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);

  /* --------------------------------------------------------------- perintah */
  const openProjectData = (p: Project) => {
    engine.pause();
    store.load(normalizeProject(p));
    engine.seek(0);
    toast(`"${p.name}" dibuka`);
  };

  const commands: Command[] = useMemo(() => {
    const setD = (d: DialogKind) => () => { engine.pause(); setDialog(d); };
    const c: Command[] = [
      { id: "file.new", label: "Proyek baru", group: "Berkas", run: () => replaceProject(newProject()) },
      { id: "file.projects", label: "Buka daftar proyek…", group: "Berkas", hint: "manajer proyek", run: setD("projects") },
      { id: "file.demo", label: "Muat proyek demo", group: "Berkas", run: () => replaceProject(demoProject()) },
      { id: "file.save", label: "Simpan proyek sebagai file JSON", group: "Berkas", run: () => download(new Blob([JSON.stringify(project, null, 2)], { type: "application/json" }), `${safeName(project.name)}.potong.json`) },
      { id: "file.import", label: "Impor file proyek / media", group: "Berkas", run: () => projectInput.current?.click() },
      { id: "file.link", label: "Impor dari tautan…", group: "Berkas", hint: "mp4, mp3, png, json", run: setD("link") },
      { id: "file.export", label: "Ekspor video…", group: "Berkas", hint: "MP4/WebM", run: setD("export") },
      { id: "rec.screen", label: "Rekam layar", group: "Rekam", run: setD("record") },
      { id: "rec.cam", label: "Rekam webcam / voice over", group: "Rekam", run: setD("record") },
      { id: "edit.undo", label: "Undo", group: "Edit", hint: "Ctrl+Z", run: () => store.undo() },
      { id: "edit.redo", label: "Redo", group: "Edit", hint: "Ctrl+Y", run: () => store.redo() },
      { id: "edit.split", label: "Potong di playhead", group: "Edit", hint: "S", run: splitAtPlayhead },
      { id: "edit.delete", label: "Hapus klip terpilih", group: "Edit", hint: "Del", run: () => deleteSelected(false) },
      { id: "edit.ripple", label: "Hapus & rapatkan (ripple)", group: "Edit", hint: "Shift+Del", run: () => deleteSelected(true) },
      { id: "edit.dupe", label: "Duplikat klip", group: "Edit", hint: "Ctrl+D", run: duplicateSelected },
      { id: "edit.copy", label: "Salin klip", group: "Edit", hint: "Ctrl+C", run: copySelected },
      { id: "edit.paste", label: "Tempel di playhead", group: "Edit", hint: "Ctrl+V", run: () => paste() },
      { id: "edit.all", label: "Pilih semua klip", group: "Edit", hint: "Ctrl+A", run: () => store.select(project.clips.map((x) => x.id)) },
      { id: "edit.none", label: "Batalkan seleksi", group: "Edit", hint: "Esc", run: () => store.select([]) },
      { id: "play.toggle", label: "Putar / jeda", group: "Putar", hint: "Spasi", run: () => engine.toggle() },
      { id: "play.start", label: "Ke awal", group: "Putar", hint: "Home", run: () => engine.seek(0) },
      { id: "play.end", label: "Ke akhir", group: "Putar", hint: "End", run: () => engine.seek(projectDuration(project)) },
      { id: "play.mark", label: "Tambah/hapus penanda", group: "Putar", hint: "M", run: toggleMarker },
      { id: "play.snapshot", label: "Simpan frame sebagai PNG", group: "Putar", run: () => void engine.snapshot().then((b) => (b ? download(b, `${safeName(project.name)}_frame.png`) : toast("Frame tidak bisa disimpan — media tautan tanpa CORS menandai kanvas. Simpan salinan lokal (⬇) atau gunakan mode Real-time"))) },
      { id: "tools.open", label: "Buka perkakas pintar…", group: "Pintar", run: setD("tools") },
      { id: "tools.gaps", label: "Rapatkan celah timeline", group: "Pintar", run: closeGaps },
      { id: "tools.markers", label: "Potong pada semua penanda", group: "Pintar", run: () => splitAtMarkers(false) },
      { id: "tools.markers.sel", label: "Potong klip terpilih di penanda", group: "Pintar", run: () => splitAtMarkers(true) },
      { id: "tools.silence", label: "Hapus jeda hening (auto jump-cut)", group: "Pintar", hint: "dari gelombang audio", run: () => removeSilence() },
      { id: "tools.reframe", label: "Auto-reframe klip memenuhi kanvas", group: "Pintar", run: autoReframe },
      { id: "tools.duck", label: "Ducking audio otomatis (musik mengecil)", group: "Pintar", run: () => autoDuck(0.3) },
      { id: "tools.fade", label: "Beri fade otomatis 0.6s", group: "Pintar", run: () => autoFades(0.6) },
      { id: "tools.norm", label: "Normalisasi audio terpilih", group: "Pintar", run: () => void normalizeAudio() },
      ...LAYOUTS.map((l) => ({ id: `layout.${l.id}`, label: `Tata letak: ${l.label}`, group: "Pintar", run: () => applyLayout(l.id) })),
      ...[0.5, 1, 2, 4].map((s) => ({ id: `speed.${s}`, label: `Kecepatan ${s}×`, group: "Pintar", run: () => applySpeed(s) })),
      ...FORMATS.map((f) => ({ id: `fmt.${f.id}`, label: `Format ${f.label} (${f.w}×${f.h})`, group: "Format", hint: f.hint, run: () => setFormat(f.w, f.h, true) })),
      { id: "view.media", label: "Tampilkan/sembunyikan panel media", group: "Tampilan", run: () => setPanel((p) => (p === "media" ? null : "media")) },
      { id: "view.insp", label: "Tampilkan/sembunyikan panel atur", group: "Tampilan", run: () => setPanel((p) => (p === "inspector" ? null : "inspector")) },
      { id: "view.fit", label: "Fit timeline ke jendela", group: "Tampilan", hint: "F", run: () => window.dispatchEvent(new CustomEvent("tl-fit")) },
      { id: "view.zoomin", label: "Perbesar timeline", group: "Tampilan", hint: "+", run: () => window.dispatchEvent(new CustomEvent("tl-zoom", { detail: 1.4 })) },
      { id: "view.zoomout", label: "Perkecil timeline", group: "Tampilan", hint: "−", run: () => window.dispatchEvent(new CustomEvent("tl-zoom", { detail: 1 / 1.4 })) },
      { id: "view.full", label: "Layar penuh pra-tayang", group: "Tampilan", run: () => document.getElementById("stage")?.requestFullscreen?.() },
      { id: "help.open", label: "Bantuan & pintasan keyboard", group: "Lainnya", run: setD("help") },
    ];
    return c;
  }, [project]);

  const replaceProject = (p: Project) => {
    if (store.get().project.clips.length && !confirm("Proyek saat ini akan diganti. Lanjutkan? (Masih bisa di-undo)")) return;
    engine.pause();
    store.update(() => p);
    store.select([]);
    engine.seek(0);
  };

  const openProjectFile = async (file: File) => {
    try {
      const data = JSON.parse(await file.text()) as Partial<Project>;
      const p = normalizeProject(data);
      await db.saveProject(p);
      openProjectData(p);
    } catch {
      toast("File proyek tidak valid");
    }
  };

  const resizeTimeline = (e: React.PointerEvent) => {
    const y = e.clientY, h = tlHeight;
    const move = (ev: PointerEvent) => setTlHeight(Math.min(window.innerHeight - 220, Math.max(140, h + y - ev.clientY)));
    const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-zinc-950 text-zinc-100"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        if (e.dataTransfer.files.length) return importFiles(e.dataTransfer.files);
        // Tautan yang diseret dari tab/browser dibuka di dialog impor tautan.
        const text = e.dataTransfer.getData("text/uri-list") || e.dataTransfer.getData("text/plain");
        const links = extractLinks(text);
        if (links.length) {
          engine.pause();
          setLinkSeed(links.join("\n"));
          setDialog("link");
        }
      }}>
      <header className="flex items-center gap-1.5 overflow-x-auto border-b border-zinc-800 bg-zinc-900 px-3 py-2">
        <span className="mr-1 shrink-0 text-base font-black tracking-tight"><span className="text-violet-400">✂</span> Potong</span>
        <input aria-label="Nama proyek" value={project.name} onChange={(e) => store.update((p) => ({ ...p, name: e.target.value }), "name")}
          className="w-36 shrink-0 rounded bg-transparent px-2 py-1 text-sm hover:bg-zinc-800 focus:bg-zinc-800" />
        <Btn title="Undo (Ctrl+Z)" disabled={!canUndo} onClick={() => store.undo()}>↶</Btn>
        <Btn title="Redo (Ctrl+Y)" disabled={!canRedo} onClick={() => store.redo()}>↷</Btn>
        <Btn title="Bilah perintah (Ctrl+K)" onClick={() => setDialog("palette")} className="gap-1">⌘ <span className="text-zinc-500">Cari…</span></Btn>
        <div className="ml-auto" />
        <Btn className="md:hidden" active={panel === "media"} onClick={() => setPanel(panel === "media" ? null : "media")}>Media</Btn>
        <Btn className="lg:hidden" active={panel === "inspector"} onClick={() => setPanel(panel === "inspector" ? null : "inspector")}>Atur</Btn>
        <Btn title="Daftar proyek" onClick={() => setDialog("projects")}>📁 Proyek</Btn>
        <Btn title="Perkakas pintar" onClick={() => { engine.pause(); setDialog("tools"); }}>✨ Pintar</Btn>
        <Btn onClick={() => replaceProject(demoProject())}>Demo</Btn>
        <Btn onClick={() => projectInput.current?.click()}>Buka</Btn>
        <Btn title="Simpan proyek sebagai JSON" onClick={() => download(new Blob([JSON.stringify(project, null, 2)], { type: "application/json" }), `${safeName(project.name)}.potong.json`)}>Simpan</Btn>
        <Btn title="Impor media dari tautan (mp4, mp3, gambar, .potong.json)" onClick={() => { engine.pause(); setDialog("link"); }}>🔗 Tautan</Btn>
        <Btn onClick={() => { engine.pause(); setDialog("record"); }}>● Rekam</Btn>
        <Btn title="Bantuan" onClick={() => setDialog("help")}>?</Btn>
        <Btn active className="sticky right-0 shadow-lg" onClick={() => { engine.pause(); setDialog("export"); }}>⬇ Ekspor</Btn>
        <input ref={projectInput} type="file" multiple hidden accept=".json,video/*,audio/*,image/*,.srt,.mkv,.mov"
        onChange={(e) => { const files = Array.from(e.target.files ?? []); if (files.length) void importFiles(files.filter((f) => !/\.json$/i.test(f.name))); const j = files.find((f) => /\.json$/i.test(f.name)); if (j) void openProjectFile(j); e.target.value = ""; }} />
      </header>

      <StatusBar saved={saved} />

      <main className="relative flex min-h-0 flex-1">
        <aside className={cn("w-64 shrink-0 border-r border-zinc-800 bg-zinc-900 md:static md:block", panel === "media" ? "absolute inset-y-0 left-0 z-40" : "hidden")}>
          <MediaPanel />
        </aside>
        <div className="min-w-0 flex-1"><Preview /></div>
        <aside className={cn("w-72 shrink-0 overflow-y-auto border-l border-zinc-800 bg-zinc-900 lg:static lg:block", panel === "inspector" ? "absolute inset-y-0 right-0 z-40" : "hidden")}>
          <Inspector />
        </aside>
      </main>

      <div onPointerDown={resizeTimeline} className="h-1.5 shrink-0 cursor-ns-resize touch-none bg-zinc-800 hover:bg-violet-600" />
      <div className="shrink-0" style={{ height: tlHeight, maxHeight: "50dvh" }}><Timeline /></div>

      {dialog === "export" && <ExportDialog onClose={() => setDialog(null)} />}
      {dialog === "record" && <RecordDialog onClose={() => setDialog(null)} />}
      {dialog === "help" && <HelpDialog onClose={() => setDialog(null)} />}
      {dialog === "tools" && <SmartTools onClose={() => setDialog(null)} />}
      {dialog === "projects" && <ProjectsDialog current={project} onOpen={openProjectData} onClose={() => setDialog(null)} />}
      {dialog === "link" && <LinkDialog initial={linkSeed} onClose={() => { setDialog(null); setLinkSeed(""); }} />}
      {dialog === "palette" && <CommandPalette commands={commands} onClose={() => setDialog(null)} />}
      {message && <div role="status" className="fixed right-4 top-14 z-[80] max-w-[min(90vw,26rem)] rounded-lg bg-violet-600 px-4 py-2 text-sm shadow-xl">{message}</div>}
    </div>
  );
}
