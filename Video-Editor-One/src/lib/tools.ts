/**
 * Perkakas "pintar" Potong: otomatisasi yang biasanya dikerjakan manual.
 * Semua bekerja di data proyek saja — tidak ada media yang diunggah.
 */
import { toast } from "../actions";
import { engine } from "./engine";
import type { Asset, Clip, Project } from "../types";
import { projectDuration, store, uid } from "../store";

/* ------------------------------------------------------------------ format */

export const FORMATS: { id: string; label: string; w: number; h: number; hint: string }[] = [
  { id: "yt", label: "YouTube", w: 1920, h: 1080, hint: "16:9 lanskap" },
  { id: "shorts", label: "Reels / TikTok", w: 1080, h: 1920, hint: "9:16 potret" },
  { id: "square", label: "Instagram kotak", w: 1080, h: 1080, hint: "1:1" },
  { id: "portrait", label: "Potret 4:5", w: 1080, h: 1350, hint: "feed Instagram" },
  { id: "cinema", label: "Sinema", w: 1920, h: 804, hint: "2.39:1" },
  { id: "hd", label: "HD siap pakai", w: 1280, h: 720, hint: "ringan" },
  { id: "vertical-hd", label: "Potret HD", w: 720, h: 1280, hint: "ringan, 9:16" },
];

/** Ubah ukuran kanvas proyek; `reframe` memaksa klip visual mengisi bidang baru. */
export function setFormat(w: number, h: number, reframe = false) {
  if (w < 64 || h < 64) return toast("Ukuran terlalu kecil");
  store.update((p) => ({
    ...p,
    width: Math.round(w),
    height: Math.round(h),
    clips: reframe ? p.clips.map((c) => (c.type === "video" || c.type === "image" ? { ...c, fit: "cover" as const, x: 0, y: 0 } : c)) : p.clips,
  }));
  toast(`Kanvas ${Math.round(w)}×${Math.round(h)}${reframe ? " · klip dimuat ulang" : ""}`);
}

/* ------------------------------------------------------------------- editing */

/** Rapatkan celah: klip pada tiap track disambung rapat (tumpang tindih ikut dirapikan). */
export function closeGaps() {
  let moved = 0;
  store.update((p) => {
    const clips = p.clips.map((c) => ({ ...c }));
    for (const t of p.tracks) {
      const list = clips.filter((c) => c.trackId === t.id).sort((a, b) => a.start - b.start);
      let cursor: number | null = null;
      for (const c of list) {
        const target = cursor ?? c.start;
        if (Math.abs(target - c.start) > 0.02) moved++;
        c.start = Math.round(target * 100) / 100;
        cursor = c.start + c.duration;
      }
    }
    return { ...p, clips };
  });
  toast(moved ? `${moved} klip digeser untuk menutup celah` : "Timeline sudah rapat");
}

/** Potong klip yang dilewati penanda. `onlySelected` membatasi pada klip terpilih. */
export function splitAtMarkers(onlySelected = false) {
  const s = store.get();
  const marks = s.project.markers;
  if (!marks.length) return toast("Belum ada penanda (tekan M)");
  if (onlySelected && !s.selected.length) return toast("Pilih klip dulu (Ctrl+klik)");
  const sel = new Set(s.selected);
  const locked = new Set(s.project.tracks.filter((t) => t.locked).map((t) => t.id));
  let cut = 0;
  let touched = 0;
  store.update((pr) => ({
    ...pr,
    clips: pr.clips.flatMap((c) => {
      if (locked.has(c.trackId) || (onlySelected && !sel.has(c.id))) return [c];
      const cuts = marks.filter((m) => m > c.start + 0.05 && m < c.start + c.duration - 0.05);
      if (!cuts.length) return [c];
      cut += cuts.length;
      touched++;
      const edges = [c.start, ...cuts, c.start + c.duration];
      return edges.slice(0, -1).map((a, i) => {
        const dur = edges[i + 1] - a;
        const base: Clip = i === 0 ? c : { ...c, id: uid(), fadeIn: 0, transitionIn: "none" };
        return { ...base, start: a, duration: dur, inPoint: c.inPoint + (a - c.start) * c.speed };
      });
    }),
  }));
  if (!cut) return toast("Tidak ada klip yang dilewati penanda");
  toast(`${touched} klip dipotong di ${cut} titik penanda`);
}

/** Ubah kecepatan semua klip terpilih (durasi ikut menyesuaikan). */
export function applySpeed(speed: number) {
  const s = store.get();
  const sel = s.project.clips.filter((c) => s.selected.includes(c.id));
  if (!sel.length) return toast("Pilih klip dulu");
  store.update((p) => ({ ...p, clips: p.clips.map((c) => (s.selected.includes(c.id) ? { ...c, speed, duration: (c.duration * c.speed) / speed } : c)) }));
  toast(`Kecepatan ${speed}× pada ${sel.length} klip`);
}

/** Beri fade masuk/keluar halus pada klip terpilih. */
export function autoFades(sec = 0.6) {
  const s = store.get();
  const n = s.project.clips.filter((c) => s.selected.includes(c.id)).length;
  if (!n) return toast("Pilih klip dulu");
  store.update((p) => ({
    ...p,
    clips: p.clips.map((c) => (s.selected.includes(c.id) ? { ...c, fadeIn: c.fadeIn || sec, fadeOut: c.fadeOut || sec } : c)),
  }));
  toast(`Fade ${sec}s pada ${n} klip`);
}

/* -------------------------------------------------------------------- audio */

/** Deteksi ketukan dari puncak gelombang audio. */
export function detectBeats(asset: Asset, opts: { sensitivity?: number; from?: number; to?: number; minGap?: number } = {}): number[] | null {
  const peaks = asset.peaks;
  if (!peaks?.length || !Number.isFinite(asset.duration) || asset.duration <= 0) return null;
  const rate = peaks.length / asset.duration;
  const from = Math.max(0, opts.from ?? 0);
  const to = Math.min(asset.duration, opts.to ?? asset.duration);
  const i0 = Math.max(0, Math.floor(from * rate));
  const i1 = Math.min(peaks.length, Math.ceil(to * rate));
  const win = peaks.slice(i0, i1);
  if (win.length < 8) return null;
  const mean = win.reduce((a, b) => a + b, 0) / win.length;
  const th = mean * (opts.sensitivity ?? 1.6);
  const gap = Math.max(1, Math.round((opts.minGap ?? 0.25) * rate));
  const out: number[] = [];
  let last = -gap;
  for (let i = 1; i < win.length - 1; i++) {
    const v = win[i];
    if (v > th && v >= win[i - 1] && v >= win[i + 1] && i - last >= gap) {
      out.push(from + i / rate);
      last = i;
    }
  }
  return out.slice(0, 800);
}

/** Tambah penanda pada ketukan musik (dipakai untuk sinkron potongan). */
export function beatsToMarkers(asset: Asset, sensitivity = 1.6) {
  const beats = detectBeats(asset, { sensitivity, minGap: 0.2 });
  if (!beats?.length) return toast("Ketukan tidak terdeteksi — coba sensitivitas lebih rendah");
  const offset = engine.time;
  store.update((p) => {
    const marks = [...p.markers];
    for (const b of beats) {
      const t = Math.round((offset + b) * 100) / 100;
      if (!marks.some((m) => Math.abs(m - t) < 0.08)) marks.push(t);
    }
    return { ...p, markers: marks.sort((a, b) => a - b) };
  });
  toast(`${beats.length} penanda ketukan ditambahkan`);
}

/** Musik otomatis mengecil saat ada video yang bersuara. */
export function autoDuck(level = 0.3) {
  let pieces = 0;
  store.update((p: Project) => {
    const speech = p.clips.filter((c) => c.type === "video" && !c.muted);
    if (!speech.length) return p;
    const edges = new Set<number>();
    for (const c of speech) { edges.add(c.start); edges.add(c.start + c.duration); }
    const list = p.clips.flatMap((c) => {
      if (c.type !== "audio" || c.muted) return [c];
      const pts = [c.start, ...[...edges].filter((t) => t > c.start + 0.08 && t < c.start + c.duration - 0.08).sort((a, b) => a - b), c.start + c.duration];
      if (pts.length < 3) {
        const mid = c.start + c.duration / 2;
        return speech.some((s) => mid >= s.start && mid < s.start + s.duration) ? [{ ...c, volume: c.volume * level }] : [c];
      }
      pieces += pts.length - 1;
      return pts.slice(0, -1).map((a, i) => {
        const b = pts[i + 1];
        const mid = (a + b) / 2;
        const ducked = speech.some((s) => mid >= s.start && mid < s.start + s.duration);
        return { ...c, id: i === 0 ? c.id : uid(), start: a, duration: b - a, inPoint: c.inPoint + (a - c.start) * c.speed, volume: ducked ? Math.round(c.volume * level * 100) / 100 : c.volume };
      });
    });
    return { ...p, clips: list };
  });
  toast(pieces ? `Ducking diterapkan pada ${pieces} potongan audio` : "Tidak ada audio yang perlu dikecilkan");
}

/** Samakan keras suara klip audio terpilih (perkiraan). */
export async function normalizeAudio() {
  const s = store.get();
  const sel = s.project.clips.filter((c) => s.selected.includes(c.id) && c.type === "audio");
  if (!sel.length) return toast("Pilih klip audio dulu");
  const ac = new AudioContext();
  try {
    const out: Record<string, number> = {};
    const remote = sel.filter((c) => !s.assets.find((a) => a.id === c.assetId)?.blob?.size);
    if (remote.length === sel.length) return toast("Audio dari tautan yang diputar langsung tidak bisa dianalisis — simpan salinan lokalnya (⬇) dulu");
    for (const c of sel) {
      const asset = s.assets.find((a) => a.id === c.assetId);
      if (!asset?.blob?.size) continue;
      const buf = await ac.decodeAudioData(await asset.blob.slice(0, Math.min(asset.blob.size, 24 * 1024 * 1024)).arrayBuffer());
      const ch = buf.getChannelData(0);
      let peak = 0;
      for (let i = 0; i < ch.length; i += 32) peak = Math.max(peak, Math.abs(ch[i]));
      out[c.id] = peak > 0.001 ? Math.min(2, 0.92 / peak) : 1;
    }
    const n = Object.keys(out).length;
    store.update((p) => ({ ...p, clips: p.clips.map((c) => (out[c.id] !== undefined ? { ...c, volume: Math.round(out[c.id] * 100) / 100 } : c)) }));
    toast(n ? `${n} klip audio dinormalisasi` : "Audio tidak terbaca");
  } catch {
    toast("Format audio tidak bisa dianalisis");
  } finally {
    ac.close();
  }
}

/* ------------------------------------------------------------------ silence */

export type SilenceOpts = { thresholdDb?: number; minSilence?: number; padding?: number; onlySelected?: boolean };
/** Satu bagian klip yang dipertahankan; `offset` relatif terhadap awal klip asli. */
export type SilencePiece = { offset: number; dur: number; inPoint: number };
export type SilencePlan = { clipId: string; trackId: string; start: number; end: number; removed: number; pieces: SilencePiece[] };

const canAnalyze = (c: Clip, byId: Map<string, Asset>) =>
  (c.type === "audio" || c.type === "video") && !!c.assetId && !!byId.get(c.assetId)?.peaks?.length;

/** Berapa klip yang punya data gelombang dan siap dianalisis jeda heningnya. */
export function analysableClips(p: Project, assets: Asset[], selected: string[], onlySelected = false) {
  const byId = new Map(assets.map((a) => [a.id, a]));
  const locked = new Set(p.tracks.filter((t) => t.locked).map((t) => t.id));
  return p.clips.filter((c) => canAnalyze(c, byId) && !locked.has(c.trackId) && (!onlySelected || selected.includes(c.id))).length;
}

/**
 * Rencanakan pemotongan jeda hening dari puncak gelombang (tanpa mengubah proyek).
 * Ambang dalam dBFS; bagian sunyi lebih pendek dari `minSilence` tidak diganggu.
 */
export function planSilence(p: Project, assets: Asset[], selected: string[], opts: SilenceOpts = {}): SilencePlan[] {
  const { thresholdDb = -38, minSilence = 0.35, padding = 0.08, onlySelected = false } = opts;
  const byId = new Map(assets.map((a) => [a.id, a]));
  const locked = new Set(p.tracks.filter((t) => t.locked).map((t) => t.id));
  const threshold = Math.pow(10, thresholdDb / 20);
  const plans: SilencePlan[] = [];

  for (const c of p.clips) {
    if (locked.has(c.trackId) || (onlySelected && !selected.includes(c.id)) || !canAnalyze(c, byId)) continue;
    const asset = byId.get(c.assetId!)!;
    const peaks = asset.peaks!;
    const rate = peaks.length / Math.max(0.001, asset.duration);
    const i0 = Math.max(0, Math.floor(c.inPoint * rate));
    const i1 = Math.min(peaks.length, Math.ceil((c.inPoint + c.duration * c.speed) * rate));
    if (i1 - i0 < 4) continue;

    // Rentang hening dalam waktu lokal klip (0 … duration), sudah dipersempit oleh padding.
    const sil: { a: number; b: number }[] = [];
    let run = -1;
    for (let i = i0; i <= i1; i++) {
      const quiet = i < i1 && peaks[i] < threshold;
      if (quiet) { if (run < 0) run = i; continue; }
      if (run < 0) continue;
      const la = Math.max(0, (run / rate - c.inPoint) / c.speed);
      const lb = Math.min(c.duration, (i / rate - c.inPoint) / c.speed);
      run = -1;
      const len = lb - la;
      if (len < minSilence) continue;
      const pad = Math.min(padding, len / 3);
      sil.push({ a: la + pad, b: lb - pad });
    }
    if (!sil.length) continue;

    const kept: { a: number; b: number }[] = [];
    let cursor = 0;
    for (const s of sil) {
      if (s.a > cursor + 0.02) kept.push({ a: cursor, b: s.a });
      cursor = Math.max(cursor, s.b);
    }
    if (c.duration > cursor + 0.02) kept.push({ a: cursor, b: c.duration });

    const pieces: SilencePiece[] = [];
    let offset = 0;
    for (const k of kept) {
      const len = k.b - k.a;
      if (len < 0.1) continue;
      pieces.push({ offset, dur: len, inPoint: c.inPoint + k.a * c.speed });
      offset += len;
    }
    if (!pieces.length) continue;
    const removed = c.duration - offset;
    if (removed < 0.08) continue;
    plans.push({ clipId: c.id, trackId: c.trackId, start: c.start, end: c.start + c.duration, removed, pieces });
  }
  return plans;
}

/**
 * Hapus jeda hening pada klip audio/video (auto jump-cut).
 * Bila `ripple` aktif, klip lain di track yang sama ikut bergeser agar tidak ada celah.
 */
export function removeSilence(opts: SilenceOpts & { ripple?: boolean } = {}) {
  const s = store.get();
  const plans = planSilence(s.project, s.assets, s.selected, opts);
  if (!plans.length) return toast("Tidak ada jeda hening yang perlu dihapus");
  const ripple = opts.ripple ?? true;
  const byClip = new Map(plans.map((pl) => [pl.clipId, pl]));
  const shiftOf = (clipId: string, trackId: string, start: number) =>
    plans.filter((pl) => pl.trackId === trackId && pl.clipId !== clipId && pl.end <= start + 0.001).reduce((n, pl) => n + pl.removed, 0);
  const keptIds: string[] = [];
  store.update((proj) => ({
    ...proj,
    clips: proj.clips.flatMap((c) => {
      const plan = byClip.get(c.id);
      if (!plan) {
        const shift = ripple ? shiftOf(c.id, c.trackId, c.start) : 0;
        return [shift > 0.001 ? { ...c, start: Math.max(0, Math.round((c.start - shift) * 1000) / 1000) } : c];
      }
      const base = ripple ? Math.max(0, c.start - shiftOf(c.id, c.trackId, c.start)) : c.start;
      const last = plan.pieces.length - 1;
      return plan.pieces.map((pc, i) => {
        const id = i === 0 ? c.id : uid();
        keptIds.push(id);
        return {
          ...c,
          id,
          start: Math.round((base + pc.offset) * 1000) / 1000,
          duration: Math.round(pc.dur * 1000) / 1000,
          inPoint: pc.inPoint,
          fadeIn: i === 0 ? c.fadeIn : 0,
          fadeOut: i === last ? c.fadeOut : 0,
          transitionIn: i === 0 ? c.transitionIn : ("none" as const),
          transitionOut: i === last ? c.transitionOut : ("none" as const),
        };
      });
    }),
  }));
  const removed = plans.reduce((n, pl) => n + pl.removed, 0);
  const parts = plans.reduce((n, pl) => n + pl.pieces.length, 0);
  store.select([...new Set(keptIds)]);
  toast(`${plans.length} klip dipadatkan · ${parts} bagian · ${removed.toFixed(1)} dtk hening dihapus`);
}

/* ------------------------------------------------------------------ visual */

/** Semua klip visual terpilih memenuhi bidang (berguna saat ganti rasio). */
export function autoReframe() {
  const s = store.get();
  const ids = new Set(s.selected.length ? s.selected : s.project.clips.map((c) => c.id));
  store.update((p) => ({ ...p, clips: p.clips.map((c) => (ids.has(c.id) && (c.type === "video" || c.type === "image") ? { ...c, fit: "cover" as const, x: 0, y: 0, scale: 1 } : c)) }));
  toast("Klip direframe memenuhi kanvas");
}

/** Susun klip terpilih jadi tata letak split-screen. */
export const LAYOUTS: { id: string; label: string; n: number; place: (i: number, k: number) => { x: number; y: number; scale: number } }[] = [
  { id: "side", label: "2 samping", n: 2, place: (i) => ({ x: i === 0 ? -0.25 : 0.25, y: 0, scale: 0.5 }) },
  { id: "stack", label: "2 tumpuk", n: 2, place: (i) => ({ x: 0, y: i === 0 ? -0.25 : 0.25, scale: 0.5 }) },
  { id: "grid4", label: "Grid 4", n: 4, place: (i) => ({ x: (i % 2 === 0 ? -0.25 : 0.25), y: i < 2 ? -0.25 : 0.25, scale: 0.5 }) },
  { id: "main", label: "1 besar + 1 kecil", n: 2, place: (i) => (i === 0 ? { x: 0, y: 0, scale: 1 } : { x: 0.32, y: -0.3, scale: 0.28 }) },
  { id: "pip3", label: "1 besar + 2 kecil", n: 3, place: (i) => (i === 0 ? { x: 0, y: 0, scale: 1 } : { x: 0.3, y: i === 1 ? -0.28 : 0.02, scale: 0.24 }) },
];

/** Terapkan tata letak pada klip terpilih (posisi & skala relatif kanvas). */
export function applyLayout(id: string) {
  const layout = LAYOUTS.find((l) => l.id === id);
  if (!layout) return;
  const s = store.get();
  const sel = s.project.clips.filter((c) => s.selected.includes(c.id));
  if (sel.length < 2) return toast("Pilih 2 klip atau lebih untuk tata letak");
  store.update((p) => ({
    ...p,
    clips: p.clips.map((c) => {
      const i = sel.findIndex((x) => x.id === c.id);
      if (i < 0) return c;
      const k = Math.min(layout.n, sel.length);
      const pos = layout.place(i % layout.n, k);
      return { ...c, x: Math.round(pos.x * p.width), y: Math.round(pos.y * p.height), scale: pos.scale, fit: "cover" as const, radius: c.radius || 4 };
    }),
  }));
  toast(`Tata letak "${layout.label}" diterapkan`);
}

/** Ringkasan proyek untuk status bar & galeri. */
export function projectStats(p: Project) {
  const dur = projectDuration(p);
  const h = Math.floor(dur / 3600), m = Math.floor((dur % 3600) / 60), s = Math.floor(dur % 60);
  return {
    duration: dur,
    label: `${h ? `${h}:` : ""}${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`,
    clips: p.clips.length,
    visuals: p.clips.filter((c) => c.type !== "audio").length,
    audio: p.clips.filter((c) => c.type === "audio").length,
    texts: p.clips.filter((c) => c.type === "text").length,
    tracks: p.tracks.length,
  };
}

export const fmtBytes = (n: number) => {
  if (n < 1024) return `${n} B`;
  if (n < 1048576) return `${(n / 1024).toFixed(0)} KB`;
  if (n < 1073741824) return `${(n / 1048576).toFixed(1)} MB`;
  return `${(n / 1073741824).toFixed(2)} GB`;
};

/** Kumpulan perintah yang bisa dicari — dipakai bilah perintah. */
export type Command = { id: string; label: string; group: string; hint?: string; run: () => void };
