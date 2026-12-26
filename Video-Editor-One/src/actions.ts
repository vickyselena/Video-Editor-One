import { engine } from "./lib/engine";
import { importFile } from "./lib/media";
import { parseSrt } from "./lib/srt";
import { makeClip, makeTrack, projectDuration, store, uid } from "./store";
import type { Asset, Clip, ClipType, Project, TrackKind } from "./types";

export function toast(msg: string) {
  window.dispatchEvent(new CustomEvent("toast", { detail: msg }));
}

const overlaps = (p: Project, trackId: string, start: number, dur: number) =>
  p.clips.some((c) => c.trackId === trackId && start < c.start + c.duration - 0.001 && start + dur > c.start + 0.001);

/** Pilih track yang kosong pada rentang waktu; buat baru bila perlu. */
function placeTrack(p: Project, kind: TrackKind, start: number, dur: number, preferred: string[]) {
  const usable = p.tracks.filter((t) => t.kind === kind && !t.locked && !overlaps(p, t.id, start, dur));
  const found = preferred.map((n) => usable.find((t) => t.name.startsWith(n))).find(Boolean) ?? usable[usable.length - 1];
  if (found) return { p, id: found.id };
  const n = p.tracks.filter((t) => t.kind === kind).length + 1;
  const t = makeTrack(kind === "audio" ? `Audio ${n}` : `Lapisan ${n}`, kind);
  return { p: { ...p, tracks: kind === "audio" ? [...p.tracks, t] : [t, ...p.tracks] }, id: t.id };
}

export function addClip(type: ClipType, extra: Partial<Clip> = {}, at?: number, trackId?: string) {
  const start = Math.max(0, at ?? engine.time);
  let id = "";
  store.update((proj) => {
    const kind: TrackKind = type === "audio" ? "audio" : "visual";
    const dur = extra.duration ?? 5;
    const wanted = proj.tracks.find((t) => t.id === trackId && t.kind === kind && !t.locked);
    const { p, id: tid } = wanted
      ? { p: proj, id: wanted.id }
      : placeTrack(proj, kind, start, dur, type === "text" ? ["Teks"] : type === "video" ? ["Video"] : kind === "audio" ? ["Audio"] : ["Overlay"]);
    const clip = makeClip(type, tid, start, extra);
    id = clip.id;
    return { ...p, clips: [...p.clips, clip] };
  });
  store.select([id]);
}

/** Tanpa `at`: video/gambar disambung di akhir lapisan Video. */
export function addAssetClip(a: Asset, at?: number, trackId?: string) {
  const p = store.get().project;
  let start = at;
  if (start === undefined) {
    const main = a.type === "audio" ? undefined : p.tracks.find((t) => t.name.startsWith("Video"));
    start = main ? p.clips.filter((c) => c.trackId === main.id).reduce((m, c) => Math.max(m, c.start + c.duration), 0) : engine.time;
    trackId = main?.id;
  }
  addClip(a.type, { assetId: a.id, name: a.name, duration: a.type === "image" ? 5 : a.duration }, start, trackId);
}

export async function importFiles(files: FileList | File[]) {
  for (const file of Array.from(files)) {
    try {
      if (/\.srt$/i.test(file.name)) { await importSrt(file); continue; }
      await importFile(file);
    } catch (e) {
      toast((e as Error).message);
    }
  }
}

export async function importSrt(file: File) {
  const cues = parseSrt(await file.text());
  if (!cues.length) return toast("Tidak ada subtitle yang terbaca");
  store.update((p) => {
    const track = makeTrack("Subtitle", "visual");
    const clips = cues.map((q) => makeClip("text", track.id, q.start, {
      name: "Subtitle", text: q.text, duration: q.end - q.start, fontSize: Math.round(p.height / 18),
      y: Math.round(p.height * 0.38), textBgOpacity: 0.6, shadow: 0, bold: false,
    }));
    return { ...p, tracks: [track, ...p.tracks], clips: [...p.clips, ...clips] };
  });
  toast(`${cues.length} subtitle diimpor`);
}

const selectedClips = () => {
  const s = store.get();
  return s.project.clips.filter((c) => s.selected.includes(c.id) && !s.project.tracks.find((t) => t.id === c.trackId)?.locked);
};

export function splitAtPlayhead() {
  const t = engine.time;
  const sel = selectedClips();
  const p = store.get().project;
  const pool = sel.length ? sel : p.clips.filter((c) => !p.tracks.find((tr) => tr.id === c.trackId)?.locked);
  const targets = new Set(pool.filter((c) => t > c.start + 0.05 && t < c.start + c.duration - 0.05).map((c) => c.id));
  if (!targets.size) return toast("Letakkan playhead di tengah klip untuk memotong");
  store.update((pr) => ({
    ...pr,
    clips: pr.clips.flatMap((c) => {
      if (!targets.has(c.id)) return [c];
      const left = t - c.start;
      return [
        { ...c, duration: left, fadeOut: 0, transitionOut: "none" as const },
        { ...c, id: uid(), start: t, duration: c.duration - left, inPoint: c.inPoint + left * c.speed, fadeIn: 0, transitionIn: "none" as const },
      ];
    }),
  }));
}

export function deleteSelected(ripple = false) {
  const sel = selectedClips();
  if (!sel.length) return;
  const ids = new Set(sel.map((c) => c.id));
  store.update((p) => {
    let clips = p.clips.filter((c) => !ids.has(c.id));
    if (ripple) {
      clips = clips.map((c) => {
        const shift = sel.filter((s) => s.trackId === c.trackId && s.start < c.start).reduce((n, s) => n + s.duration, 0);
        return shift ? { ...c, start: Math.max(0, c.start - shift) } : c;
      });
    }
    return { ...p, clips };
  });
  store.select([]);
}

let clipboard: Clip[] = [];
export function copySelected() {
  clipboard = selectedClips();
  if (clipboard.length) toast(`${clipboard.length} klip disalin`);
}

export function paste(list = clipboard, at = engine.time) {
  if (!list.length) return;
  const min = Math.min(...list.map((c) => c.start));
  const ids: string[] = [];
  store.update((proj) => {
    let p = proj;
    for (const c of list) {
      const start = at + c.start - min;
      const kind: TrackKind = c.type === "audio" ? "audio" : "visual";
      let trackId = c.trackId;
      if (!p.tracks.some((t) => t.id === trackId) || overlaps(p, trackId, start, c.duration)) ({ p, id: trackId } = placeTrack(p, kind, start, c.duration, []));
      const copy = { ...c, id: uid(), start, trackId };
      ids.push(copy.id);
      p = { ...p, clips: [...p.clips, copy] };
    }
    return p;
  });
  store.select(ids);
}

export function duplicateSelected() {
  const sel = selectedClips();
  if (sel.length) paste(sel, Math.max(...sel.map((c) => c.start + c.duration)));
}

export function detachAudio(c: Clip) {
  store.update((proj) => {
    const { p, id } = placeTrack(proj, "audio", c.start, c.duration, ["Audio"]);
    const audio: Clip = { ...c, id: uid(), type: "audio", trackId: id, muted: false, name: `Audio - ${c.name}` };
    return { ...p, clips: [...p.clips.map((x) => (x.id === c.id ? { ...x, muted: true } : x)), audio] };
  });
}

/** Sisipkan frame saat ini dari klip video sebagai gambar diam 2 detik. */
export async function freezeFrame(c: Clip) {
  const t = engine.time;
  if (t <= c.start || t >= c.start + c.duration) return toast("Arahkan playhead ke dalam klip");
  engine.pause();
  const asset = store.get().assets.find((a) => a.id === c.assetId);
  if (!asset) return;
  const v = document.createElement("video");
  v.muted = true;
  v.src = asset.url;
  await new Promise((r) => (v.onloadeddata = r));
  await new Promise((r) => { v.onseeked = r; v.currentTime = c.inPoint + (t - c.start) * c.speed; });
  const cv = document.createElement("canvas");
  cv.width = v.videoWidth;
  cv.height = v.videoHeight;
  cv.getContext("2d")!.drawImage(v, 0, 0);
  const blob = await new Promise<Blob>((r) => cv.toBlob((b) => r(b!), "image/png"));
  const img = await importFile(new File([blob], `freeze-${uid()}.png`, { type: "image/png" }));
  const hold = 2;
  store.update((p) => {
    const left = t - c.start;
    const clips = p.clips.flatMap((x) => {
      if (x.id === c.id) return [
        { ...x, duration: left, fadeOut: 0, transitionOut: "none" as const },
        { ...x, id: uid(), start: t + hold, duration: x.duration - left, inPoint: x.inPoint + left * x.speed, fadeIn: 0, transitionIn: "none" as const },
      ];
      return [x.trackId === c.trackId && x.start >= c.start + c.duration - 0.001 ? { ...x, start: x.start + hold } : x];
    });
    const still: Clip = { ...c, id: uid(), type: "image", assetId: img.id, name: img.name, start: t, duration: hold, inPoint: 0, speed: 1, fadeIn: 0, fadeOut: 0, transitionIn: "none", transitionOut: "none" };
    return { ...p, clips: [...clips, still] };
  });
}

export function addTrack(kind: TrackKind) {
  store.update((p) => {
    const n = p.tracks.filter((t) => t.kind === kind).length + 1;
    const t = makeTrack(kind === "audio" ? `Audio ${n}` : `Lapisan ${n}`, kind);
    return { ...p, tracks: kind === "audio" ? [...p.tracks, t] : [t, ...p.tracks] };
  });
}

export function toggleMarker() {
  const t = Math.round(engine.time * 100) / 100;
  store.update((p) => {
    const has = p.markers.some((m) => Math.abs(m - t) < 0.1);
    return { ...p, markers: has ? p.markers.filter((m) => Math.abs(m - t) >= 0.1) : [...p.markers, t].sort((a, b) => a - b) };
  });
}

export function jumpEdge(dir: 1 | -1) {
  const p = store.get().project;
  const pts = [0, projectDuration(p), ...p.markers, ...p.clips.flatMap((c) => [c.start, c.start + c.duration])].sort((a, b) => a - b);
  const t = engine.time;
  const next = dir > 0 ? pts.find((x) => x > t + 0.02) : [...pts].reverse().find((x) => x < t - 0.02);
  if (next !== undefined) engine.seek(next);
}
