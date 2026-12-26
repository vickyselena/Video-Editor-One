import { useEffect, useMemo, useRef, useState } from "react";
import { canEncodeAudio, canEncodeVideo } from "mediabunny";
import { addAssetClip, toast } from "../actions";
import { engine, webCodecsSupported, type FrameExportOptions } from "../lib/engine";
import { download, isStreamed, importFile, safeName } from "../lib/media";
import { projectDuration, useStore } from "../store";
import { Btn, Modal, Select, timecode } from "./ui";

/* ------------------------------------------------------------------ ekspor */

const RT_FORMATS: [string, string, string][] = [
  ["video/mp4;codecs=avc1.64003E,mp4a.40.2", "MP4 (H.264)", "mp4"],
  ["video/mp4", "MP4", "mp4"],
  ["video/webm;codecs=vp9,opus", "WebM (VP9)", "webm"],
  ["video/webm;codecs=vp8,opus", "WebM (VP8)", "webm"],
  ["video/webm", "WebM", "webm"],
  ["audio/webm;codecs=opus", "Audio saja (WebM)", "webm"],
  ["audio/mp4", "Audio saja (M4A)", "m4a"],
];

type AccurateFormat = {
  id: string;
  label: string;
  container: "mp4" | "webm";
  video: boolean;
  videoCodec: "avc" | "vp9" | "vp8";
  audioCodec: "aac" | "opus";
  ext: string;
  hint: string;
};

const ACCURATE_FORMATS: AccurateFormat[] = [
  { id: "mp4", label: "MP4 · H.264 + AAC", container: "mp4", video: true, videoCodec: "avc", audioCodec: "aac", ext: "mp4", hint: "paling kompatibel" },
  { id: "webm", label: "WebM · VP9 + Opus", container: "webm", video: true, videoCodec: "vp9", audioCodec: "opus", ext: "webm", hint: "bebas royalti" },
  { id: "m4a", label: "Audio saja · M4A (AAC)", container: "mp4", video: false, videoCodec: "avc", audioCodec: "aac", ext: "m4a", hint: "mix offline" },
  { id: "opus", label: "Audio saja · WebM (Opus)", container: "webm", video: false, videoCodec: "vp9", audioCodec: "opus", ext: "webm", hint: "berkas kecil" },
];

type Progress = { ratio: number; frame?: number; total?: number; renderFps?: number; elapsed?: number; audio?: boolean; note?: string };

const secs = (s: number) => {
  if (!Number.isFinite(s) || s <= 0) return "0 dtk";
  if (s < 60) return `${Math.round(s)} dtk`;
  return `${Math.floor(s / 60)} mnt ${Math.round(s % 60)} dtk`;
};

export function ExportDialog({ onClose }: { onClose: () => void }) {
  const { project, assets } = useStore();
  const canAccurate = useMemo(() => webCodecsSupported(), []);
  const supportedRT = useMemo(() => RT_FORMATS.filter(([m]) => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(m)), []);
  const [mode, setMode] = useState<"accurate" | "realtime">("accurate");
  const [accId, setAccId] = useState("mp4");
  const [mime, setMime] = useState(supportedRT[0]?.[0] ?? "");
  const [res, setRes] = useState("project");
  const [fps, setFps] = useState(String(project.fps));
  const [quality, setQuality] = useState("8");
  const [range, setRange] = useState("all");
  const [progress, setProgress] = useState<Progress | null>(null);
  const [result, setResult] = useState<{ blob: Blob; name: string } | null>(null);
  const [error, setError] = useState("");
  const [codecOk, setCodecOk] = useState<{ video: boolean; audio: boolean } | null>(null);
  const abort = useRef<AbortController | null>(null);

  const activeMode: "accurate" | "realtime" = mode === "accurate" && canAccurate ? "accurate" : "realtime";
  const acc = ACCURATE_FORMATS.find((f) => f.id === accId) ?? ACCURATE_FORMATS[0];
  const total = projectDuration(project);
  const markers = project.markers.filter((m) => m <= total);
  const [from, to] = range === "markers" && markers.length > 1 ? [markers[0], markers[markers.length - 1]] : [0, total];
  const busy = progress !== null;
  // Media tautan yang belum punya salinan lokal: audio tidak bisa di-mix offline dan kanvas bisa tercemar.
  const streamWarn = useMemo(() => {
    const used = new Set(project.clips.map((c) => c.assetId));
    return assets.filter((a) => used.has(a.id) && isStreamed(a)).map((a) => a.name);
  }, [assets, project.clips]);
  const dur = Math.max(0, to - from);
  const mbps = Number(quality);
  const est = activeMode === "accurate"
    ? ((acc.video ? (mbps * 1e6) / 8 / 1048576 : 0) + 192000 / 8 / 1048576) * dur
    : mime.startsWith("audio") ? (dur * 192000) / 8 / 1048576 : ((mbps * 1e6) / 8 / 1048576) * dur;

  useEffect(() => () => abort.current?.abort(), []);

  // Periksa lebih awal apakah codec format terpilih bisa dienkode browser ini,
  // supaya pengguna tidak menunggu render lalu gagal di tengah jalan.
  useEffect(() => {
    let live = true;
    setCodecOk(null);
    if (activeMode !== "accurate") return;
    void (async () => {
      const [video, audio] = await Promise.all([
        acc.video ? canEncodeVideo(acc.videoCodec, { width: 640, height: 360, bitrate: 1e6, frameRate: 30 }).catch(() => false) : Promise.resolve(true),
        canEncodeAudio(acc.audioCodec, { numberOfChannels: 2, sampleRate: 48000, bitrate: 192000 }).catch(() => false),
      ]);
      if (live) setCodecOk({ video, audio });
    })();
    return () => { live = false; };
  }, [activeMode, acc]);

  const videoOk = !acc.video || (codecOk?.video ?? true);
  const audioOk = codecOk?.audio ?? true;
  const blocked = activeMode === "accurate" && codecOk !== null && (!videoOk || (!acc.video && !audioOk));

  const start = async () => {
    setResult(null);
    setError("");
    abort.current = new AbortController();
    const signal = abort.current.signal;
    const short = Math.min(project.width, project.height);
    const height = res === "project" ? project.height : Math.round((project.height * Number(res)) / short);
    const fpsN = Number(fps);
    try {
      let blob: Blob | null = null;
      let name = "";
      if (activeMode === "accurate") {
        setProgress({ ratio: 0, note: "Menyiapkan mix audio & encoder…" });
        const opts: FrameExportOptions = {
          container: acc.container, video: acc.video, videoCodec: acc.videoCodec, audioCodec: acc.audioCodec,
          width: Math.round((height * project.width) / project.height), height, fps: fpsN,
          bitrate: mbps * 1e6, audioBitrate: 192000, from, to,
        };
        blob = await engine.exportFrames(opts, (p) => setProgress({ ratio: p.progress, frame: p.frame, total: p.total, renderFps: p.renderFps, elapsed: p.elapsed, audio: p.audio }), signal);
        name = `${safeName(project.name)}.${acc.ext}`;
      } else {
        setProgress({ ratio: 0 });
        blob = await engine.export({ mime, height, fps: fpsN, bitrate: mbps * 1e6, from, to, audioOnly: mime.startsWith("audio") }, (v) => setProgress({ ratio: v }), signal);
        name = `${safeName(project.name)}.${supportedRT.find((f) => f[0] === mime)?.[2] ?? "webm"}`;
      }
      if (signal.aborted) {
        /* dibatalkan pengguna */
      } else if (blob && blob.size > 0) {
        setResult({ blob, name });
        download(blob, name);
        toast(`Ekspor selesai · ${(blob.size / 1048576).toFixed(1)} MB`);
      } else {
        setError("Ekspor tidak menghasilkan berkas.");
      }
    } catch (e) {
      const msg = (e as Error).message || "Kesalahan tidak diketahui";
      setError(msg);
      toast("Ekspor gagal: " + msg);
    }
    setProgress(null);
  };

  const p = progress;
  const eta = p?.renderFps && p.total && p.frame !== undefined ? (p.total - p.frame) / p.renderFps : null;

  return (
    <Modal title="Ekspor Video" onClose={() => { abort.current?.abort(); onClose(); }} closeOnEsc={!busy}>
      {total <= 0 ? <p className="text-sm text-zinc-400">Timeline masih kosong.</p> : (
        <>
          <fieldset disabled={busy} className="space-y-3">
            {canAccurate ? (
              <Select label="Mode" value={activeMode} options={[["accurate", "Akurat · WebCodecs (frame-per-frame)"], ["realtime", "Cepat · MediaRecorder (real-time)"]]} onChange={(v) => setMode(v)} />
            ) : (
              <p className="rounded-lg bg-amber-500/10 p-2 text-[11px] leading-relaxed text-amber-300">
                Browser ini belum mendukung WebCodecs, jadi ekspor memakai perekaman real-time.
              </p>
            )}
            {activeMode === "accurate" ? (
              <Select label="Format" value={acc.id} options={ACCURATE_FORMATS.map((f) => [f.id, `${f.label} — ${f.hint}`])} onChange={setAccId} />
            ) : supportedRT.length ? (
              <Select label="Format" value={mime} options={supportedRT.map(([m, l]) => [m, l])} onChange={setMime} />
            ) : (
              <p className="text-sm text-red-400">Browser ini tidak mendukung MediaRecorder.</p>
            )}
            <Select label="Resolusi" value={res} options={[["project", `Sesuai proyek (${project.width}×${project.height})`], ["480", "480p"], ["720", "720p"], ["1080", "1080p"], ["2160", "4K (perangkat kuat)"]]} onChange={setRes} />
            <Select label="FPS" value={fps} options={[["24", "24"], ["25", "25"], ["30", "30"], ["60", "60"]]} onChange={setFps} />
            <Select label="Kualitas" value={quality} options={[["3", "Hemat (3 Mbps)"], ["8", "Tinggi (8 Mbps)"], ["16", "Sangat tinggi (16 Mbps)"], ["35", "Maksimal (35 Mbps)"]]} onChange={setQuality} />
            {markers.length > 1 && <Select label="Rentang" value={range} options={[["all", "Seluruh timeline"], ["markers", "Penanda pertama–terakhir"]]} onChange={setRange} />}
          </fieldset>

          <div className="rounded-lg bg-zinc-800/60 p-2 text-[11px] leading-relaxed text-zinc-400">
            <div className="flex justify-between gap-2"><span>Durasi</span><span className="text-zinc-200">{timecode(dur)}</span></div>
            <div className="flex justify-between gap-2"><span>Perkiraan ukuran</span><span className="text-zinc-200">{est.toFixed(est < 10 ? 1 : 0)} MB</span></div>
            <div className="flex justify-between gap-2"><span>Metode</span><span className="text-zinc-200">{activeMode === "accurate" ? `WebCodecs · ${acc.video ? "video + audio" : "audio saja"}` : "MediaRecorder real-time"}</span></div>
            {activeMode === "accurate" && acc.video && (
              <div className="flex justify-between gap-2"><span>Jumlah frame</span><span className="text-zinc-200">{Math.max(1, Math.round(dur * Number(fps)))}</span></div>
            )}
            <div className="flex justify-between gap-2"><span>Aspek</span><span className="text-zinc-200">{project.width}×{project.height} ({(project.width / project.height).toFixed(2)})</span></div>
            {activeMode === "accurate" && (
              <div className="mt-1 flex justify-between gap-2">
                <span>Codec di browser ini</span>
                <span className={blocked ? "text-red-300" : "text-zinc-200"}>
                  {codecOk === null ? "memeriksa…" : `${acc.video ? (videoOk ? acc.videoCodec.toUpperCase() : "video ✕") + " · " : ""}${audioOk ? acc.audioCodec.toUpperCase() : "audio ✕"}`}
                </span>
              </div>
            )}
            {activeMode === "accurate" && codecOk && blocked && (
              <p role="alert" className="mt-1 rounded bg-red-500/10 p-1.5 text-red-300">
                Codec untuk format ini tidak didukung browser Anda. Pilih format lain (mis. WebM) atau mode Real-time.
              </p>
            )}
            {activeMode === "accurate" && codecOk && acc.video && videoOk && !audioOk && (
              <p className="mt-1 rounded bg-amber-500/10 p-1.5 text-amber-300">
                Encoder audio {acc.audioCodec.toUpperCase()} tidak tersedia di browser ini — video akan diekspor tanpa suara. Pilih WebM (Opus) bila suara harus ikut.
              </p>
            )}
            <p className="mt-1">
              {activeMode === "accurate"
                ? "Setiap frame dirender satu per satu lalu dienkode WebCodecs, dan audio dimix offline — tidak ada frame terlewat. Kecepatan nyata diukur saat render."
                : "Render berjalan real-time — jangan pindah tab sampai selesai agar frame tidak terlewat."}
            </p>
          </div>

          {!busy && streamWarn.length > 0 && (
            <p className="rounded-lg bg-amber-500/10 p-2 text-[11px] leading-relaxed text-amber-200">
              <b>{streamWarn.length}</b> media dari tautan masih diputar langsung: {streamWarn.slice(0, 3).join(", ")}
              {streamWarn.length > 3 ? " …" : ""}. {activeMode === "accurate"
                ? "Mode Akurat tidak dapat memix audio-nya, dan kanvas bisa tercemar bila server tidak mengirim CORS. Simpan salinan lokal (⬇) di panel Media, atau pakai mode Real-time."
                : "Mode Real-time tetap bekerja, hasilnya direkam dari apa yang diputar browser."}
            </p>
          )}

          {busy && p ? (
            <>
              <div className="h-2 overflow-hidden rounded bg-zinc-800"><div className="h-full bg-violet-500 transition-[width] duration-150" style={{ width: `${Math.max(1, p.ratio * 100)}%` }} /></div>
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="min-w-0">
                  {p.note ?? (p.total ? `Merender frame ${p.frame ?? 0}/${p.total} · ${Math.round(p.ratio * 100)}%` : `Merekam… ${Math.round(p.ratio * 100)}%`)}
                  {p.total ? <span className="block text-[11px] text-zinc-500">
                    {p.renderFps ? `${p.renderFps.toFixed(1)} fps` : "mengukur…"}
                    {eta !== null && eta > 0 ? ` · sisa ± ${secs(eta)}` : ""}
                    {p.audio ? " · audio dimix" : ""}
                  </span> : null}
                </span>
                <Btn onClick={() => abort.current?.abort()}>Batalkan</Btn>
              </div>
            </>
          ) : (
            <>
              {error && <p role="alert" className="rounded-lg bg-red-500/10 p-2 text-[11px] leading-relaxed text-red-300">Ekspor gagal: {error}. {activeMode === "accurate" ? "Coba format lain (mis. WebM) atau mode Real-time." : "Coba format atau resolusi lain."}</p>}
              <div className="flex flex-wrap gap-2">
                <Btn active onClick={start} disabled={blocked || (activeMode === "realtime" && !supportedRT.length)} className="flex-1 py-2">Mulai ekspor</Btn>
                {result && <Btn onClick={() => download(result.blob, result.name)}>Unduh lagi ({(result.blob.size / 1048576).toFixed(1)} MB)</Btn>}
              </div>
            </>
          )}
        </>
      )}
    </Modal>
  );
}

/* ------------------------------------------------------------------ rekam */

export function RecordDialog({ onClose }: { onClose: () => void }) {
  const [recording, setRecording] = useState<string | null>(null);
  const [seconds, setSeconds] = useState(0);
  const rec = useRef<MediaRecorder | null>(null);
  const streams = useRef<MediaStream[]>([]);
  const video = useRef<HTMLVideoElement>(null);
  const cancelled = useRef(false);

  const cleanup = () => {
    streams.current.forEach((s) => s.getTracks().forEach((t) => t.stop()));
    streams.current = [];
  };
  useEffect(() => {
    cancelled.current = false;
    return () => {
      cancelled.current = true;
      if (rec.current?.state === "recording") rec.current.stop();
      cleanup();
    };
  }, []);
  useEffect(() => {
    if (!recording) return;
    const t = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [recording]);

  const start = async (kind: "screen" | "camera" | "mic") => {
    try {
      let stream: MediaStream;
      if (kind === "screen") {
        stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
        streams.current.push(stream);
        if (!stream.getAudioTracks().length) {
          const mic = await navigator.mediaDevices.getUserMedia({ audio: true }).catch(() => null);
          if (mic) { streams.current.push(mic); stream = new MediaStream([...stream.getVideoTracks(), ...mic.getAudioTracks()]); }
        }
      } else {
        stream = await navigator.mediaDevices.getUserMedia(kind === "camera" ? { video: true, audio: true } : { audio: true });
        streams.current.push(stream);
      }
      if (cancelled.current) return cleanup();
      const r = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      const startAt = engine.time;
      r.ondataavailable = (e) => chunks.push(e.data);
      r.onstop = async () => {
        cleanup();
        if (cancelled.current) return;
        const type = r.mimeType.split(";")[0] || (kind === "mic" ? "audio/webm" : "video/webm");
        const name = `${{ screen: "Rekam-layar", camera: "Webcam", mic: "Voiceover" }[kind]}-${Date.now()}.${type.includes("mp4") ? "mp4" : "webm"}`;
        try {
          const asset = await importFile(new File(chunks, name, { type: kind === "mic" ? type.replace("video", "audio") : type }));
          if (kind === "mic") addAssetClip(asset, startAt);
          else addAssetClip(asset);
          toast("Rekaman ditambahkan ke timeline");
          onClose();
        } catch (e) {
          toast((e as Error).message);
          setRecording(null);
        }
      };
      stream.getVideoTracks()[0]?.addEventListener("ended", () => r.state === "recording" && r.stop());
      r.start(500);
      rec.current = r;
      setSeconds(0);
      setRecording(kind);
      if (video.current && kind !== "mic") video.current.srcObject = stream;
    } catch (e) {
      cleanup();
      toast("Tidak bisa merekam: " + (e as Error).message);
    }
  };

  return (
    <Modal title="Rekam" onClose={onClose}>
      <video ref={video} autoPlay muted playsInline className={recording && recording !== "mic" ? "w-full rounded-lg bg-black" : "hidden"} />
      {recording ? (
        <div className="flex items-center justify-between">
          <span className="text-sm text-red-400">● Merekam {timecode(seconds).slice(0, 5)}</span>
          <Btn active onClick={() => rec.current?.stop()}>■ Selesai</Btn>
        </div>
      ) : (
        <div className="grid gap-2">
          <Btn className="py-3" onClick={() => start("screen")}>🖥 Rekam layar</Btn>
          <Btn className="py-3" onClick={() => start("camera")}>📹 Rekam webcam</Btn>
          <Btn className="py-3" onClick={() => start("mic")}>🎙 Voice over (mulai di posisi playhead)</Btn>
          <p className="text-[11px] text-zinc-500">Browser akan meminta izin. Perekaman memerlukan HTTPS atau localhost.</p>
        </div>
      )}
    </Modal>
  );
}

/* ------------------------------------------------------------------ bantuan */

const KEYS = [["Spasi", "Putar / jeda"], ["S", "Potong di playhead"], ["Delete", "Hapus klip"], ["Shift + Delete", "Hapus & rapatkan"], ["Ctrl+Z / Ctrl+Y", "Undo / redo"], ["Ctrl+C / Ctrl+V", "Salin / tempel"], ["Ctrl+D", "Duplikat"], ["Ctrl+A", "Pilih semua"], ["Ctrl+K", "Bilah perintah (cari semua aksi)"], ["Ctrl+O", "Impor media dari tautan"], ["F", "Fit timeline ke jendela"], ["← / →", "Geser 1 frame (Shift: 1 detik)"], ["↑ / ↓", "Lompat antar tepi klip"], ["Home / End", "Awal / akhir"], ["M", "Tambah/hapus penanda"], ["+ / −", "Zoom timeline"], ["Ctrl + scroll", "Zoom timeline"], ["Klik kanan klip", "Menu aksi cepat"], ["Esc", "Tutup dialog / batalkan seleksi"]];

export function HelpDialog({ onClose }: { onClose: () => void }) {
  return (
    <Modal title="Pintasan Keyboard" onClose={onClose}>
      <dl className="space-y-1.5 text-xs">
        {KEYS.map(([k, v]) => <div key={k} className="flex justify-between gap-3"><dt><kbd className="rounded bg-zinc-800 px-1.5 py-0.5">{k}</kbd></dt><dd className="text-zinc-400">{v}</dd></div>)}
      </dl>
      <div className="space-y-2 border-t border-zinc-800 pt-3 text-xs text-zinc-400">
        <h3 className="text-sm font-semibold text-zinc-200">Yang baru di Potong 3.0</h3>
        <ul className="list-disc space-y-1 pl-4">
          <li><b className="text-zinc-200">Ekspor frame-akurat (WebCodecs)</b> — mode baru di dialog Ekspor: tiap frame dirender satu per satu lalu di-mux ke MP4 (H.264 + AAC) atau WebM (VP9 + Opus). Tidak ada frame terlewat dan tidak terikat real-time.</li>
          <li><b className="text-zinc-200">Mix audio offline</b> — volume, fade, kecepatan, dan volume utama dihitung di luar jam dinding, jadi hasilnya presisi.</li>
          <li><b className="text-zinc-200">Hapus jeda hening</b> — auto jump-cut dari gelombang audio: bagian sunyi dibuang, klip lain di track ikut dirapatkan.</li>
          <li><b className="text-zinc-200">Potong klip terpilih di penanda</b> — hanya klip yang dipilih yang dipotong pada penanda.</li>
          <li><b className="text-zinc-200">Mode Real-time tetap ada</b> — MediaRecorder dipakai untuk browser tanpa WebCodecs atau bila codec tertentu tidak tersedia.</li>
          <li><b className="text-zinc-200">Impor dari tautan</b> — tempel URL mp4/webm/mp3/wav/png/json (bisa beberapa sekaligus). Berkas diunduh langsung oleh browser dengan bar progres; tautan Dropbox, Google Drive, dan GitHub otomatis diubah ke berkas langsung. Jika server tidak mengirim CORS, media masuk sebagai <i>putar langsung</i> dan bisa dilengkapi menjadi salinan lokal lewat tombol ⬇.</li>
        </ul>
      </div>
    </Modal>
  );
}
