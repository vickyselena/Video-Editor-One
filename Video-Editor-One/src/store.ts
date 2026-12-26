import { useSyncExternalStore } from "react";
import type { Asset, Clip, ClipType, Project, Track, TrackKind } from "./types";

export const uid = () => Math.random().toString(36).slice(2, 10);

export const defaultFilters = () => ({ brightness: 100, contrast: 100, saturate: 100, hue: 0, blur: 0, grayscale: 0, sepia: 0, invert: 0 });

export const makeTrack = (name: string, kind: TrackKind): Track => ({ id: uid(), name, kind, muted: false, hidden: false, locked: false });

export const newProject = (name = "Proyek Tanpa Judul", extra: Partial<Project> = {}): Project => ({
  id: uid(),
  name,
  updatedAt: Date.now(),
  width: 1280,
  height: 720,
  fps: 30,
  background: "#000000",
  masterVolume: 1,
  tracks: [makeTrack("Teks", "visual"), makeTrack("Overlay", "visual"), makeTrack("Video", "visual"), makeTrack("Audio 1", "audio"), makeTrack("Audio 2", "audio")],
  clips: [],
  markers: [],
  ...extra,
});

export function makeClip(type: ClipType, trackId: string, start: number, extra: Partial<Clip> = {}): Clip {
  return {
    id: uid(), trackId, type, name: type, start, duration: 5, inPoint: 0, speed: 1, volume: 1, muted: false,
    fadeIn: 0, fadeOut: 0, transitionIn: "none", transitionOut: "none", transitionDur: 0.8, motion: "none",
    x: 0, y: 0, scale: 1, rotation: 0, opacity: 1, flipH: false, flipV: false, fit: "contain",
    crop: { left: 0, right: 0, top: 0, bottom: 0 }, radius: 0, blend: "source-over",
    filters: defaultFilters(), vignette: 0, chroma: { enabled: false, color: "#00ff00", tolerance: 90 },
    color: "#ffffff", color2: "", text: "Teks Anda", font: "Arial", fontSize: 72, bold: true, italic: false,
    align: "center", strokeColor: "#000000", strokeWidth: 0, textBg: "#000000", textBgOpacity: 0, shadow: 8,
    ...extra,
  };
}

export interface State {
  project: Project;
  assets: Asset[];
  selected: string[];
  canUndo: boolean;
  canRedo: boolean;
}

let state: State = { project: newProject(), assets: [], selected: [], canUndo: false, canRedo: false };
let past: Project[] = [];
let future: Project[] = [];
let lastKey = "";
let lastTime = 0;
const listeners = new Set<() => void>();

function emit(patch: Partial<State>) {
  state = { ...state, ...patch, canUndo: past.length > 0, canRedo: future.length > 0 };
  listeners.forEach((l) => l());
}

export const store = {
  get: () => state,
  subscribe(l: () => void) {
    listeners.add(l);
    return () => { listeners.delete(l); };
  },
  /** Ubah proyek. Perubahan beruntun dengan `key` sama digabung jadi satu langkah undo. */
  update(fn: (p: Project) => Project, key = "") {
    let next = fn(state.project);
    if (next === state.project) return;
    if (next.updatedAt === state.project.updatedAt) next = { ...next, updatedAt: Date.now() };
    const now = Date.now();
    if (!key || key !== lastKey || now - lastTime > 1000) {
      past.push(state.project);
      if (past.length > 100) past.shift();
    }
    lastKey = key;
    lastTime = now;
    future = [];
    emit({ project: next });
  },
  patchClip(id: string, patch: Partial<Clip>, key = "") {
    store.update((p) => ({ ...p, clips: p.clips.map((c) => (c.id === id ? { ...c, ...patch } : c)) }), key);
  },
  load(project: Project) {
    past = [];
    future = [];
    emit({ project, selected: [] });
  },
  undo() {
    const prev = past.pop();
    if (!prev) return;
    future.push(state.project);
    lastKey = "";
    emit({ project: prev });
  },
  redo() {
    const next = future.pop();
    if (!next) return;
    past.push(state.project);
    lastKey = "";
    emit({ project: next });
  },
  select(selected: string[]) { emit({ selected }); },
  addAsset(a: Asset) { emit({ assets: [...state.assets.filter((x) => x.id !== a.id), a] }); },
  patchAsset(id: string, patch: Partial<Asset>) { emit({ assets: state.assets.map((a) => (a.id === id ? { ...a, ...patch } : a)) }); },
  removeAsset(id: string) {
    emit({ assets: state.assets.filter((a) => a.id !== id) });
    store.update((p) => ({ ...p, clips: p.clips.filter((c) => c.assetId !== id) }));
  },
};

export function useStore(): State {
  return useSyncExternalStore(store.subscribe, store.get);
}

export const projectDuration = (p: Project) => p.clips.reduce((m, c) => Math.max(m, c.start + c.duration), 0);

const num = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : d);
const clampNum = (v: unknown, a: number, b: number, d: number) => Math.min(b, Math.max(a, num(v, d)));
const CLIP_TYPES: ClipType[] = ["video", "image", "audio", "text", "color"];

/**
 * Validasi & lengkapi data proyek dari berkas JSON / penyimpanan versi lama.
 * Filter, crop, dan chroma yang tidak lengkap diisi nilai bawaan agar klip tetap aman dirender.
 */
export function normalizeProject(data: Partial<Project>): Project {
  if (!data || !Array.isArray(data.tracks) || !Array.isArray(data.clips)) throw new Error("File proyek tidak valid");
  const base = newProject(String(data.name || "Proyek Tanpa Judul"));
  let tracks: Track[] = (data.tracks as Partial<Track>[])
    .filter((t) => t && typeof t.id === "string")
    .map((t) => {
      const kind: TrackKind = t.kind === "audio" ? "audio" : "visual";
      return {
        ...makeTrack(String(t.name || (kind === "audio" ? "Audio" : "Lapisan")), kind),
        ...t,
        kind,
        id: String(t.id),
        muted: !!t.muted,
        hidden: !!t.hidden,
        locked: !!t.locked,
      };
    });
  if (!tracks.length) tracks = base.tracks;

  /** Track yang dirujuk klip tapi tidak ada di proyek: cari pengganti atau buat baru. */
  const fallbackTrack = (kind: TrackKind) => {
    const found = tracks.find((t) => t.kind === kind);
    if (found) return found.id;
    const t = makeTrack(kind === "audio" ? "Audio" : "Lapisan", kind);
    tracks = kind === "audio" ? [...tracks, t] : [t, ...tracks];
    return t.id;
  };

  const clips: Clip[] = (data.clips as Partial<Clip>[])
    .filter((c) => c && typeof c.id === "string" && typeof c.type === "string")
    .map((raw) => {
      const type = (CLIP_TYPES.includes(raw.type as ClipType) ? raw.type : "video") as ClipType;
      const kind: TrackKind = type === "audio" ? "audio" : "visual";
      const known = raw.trackId && tracks.some((t) => t.id === raw.trackId);
      const def = makeClip(type, known ? String(raw.trackId) : fallbackTrack(kind), Math.max(0, num(raw.start, 0)));
      return {
        ...def,
        ...raw,
        id: String(raw.id),
        type,
        trackId: known ? String(raw.trackId) : def.trackId,
        name: String(raw.name || def.name),
        start: Math.max(0, num(raw.start, 0)),
        duration: Math.max(0.05, num(raw.duration, 5)),
        inPoint: Math.max(0, num(raw.inPoint, 0)),
        speed: clampNum(raw.speed, 0.05, 16, 1),
        volume: clampNum(raw.volume, 0, 4, 1),
        opacity: clampNum(raw.opacity, 0, 1, 1),
        scale: clampNum(raw.scale, 0.01, 50, 1),
        radius: clampNum(raw.radius, 0, 50, 0),
        fadeIn: Math.max(0, num(raw.fadeIn, 0)),
        fadeOut: Math.max(0, num(raw.fadeOut, 0)),
        muted: !!raw.muted,
        filters: { ...defaultFilters(), ...(raw.filters ?? {}) },
        crop: { left: 0, right: 0, top: 0, bottom: 0, ...(raw.crop ?? {}) },
        chroma: { enabled: false, color: "#00ff00", tolerance: 90, ...(raw.chroma ?? {}) },
      } as Clip;
    });

  const markers = Array.isArray(data.markers)
    ? [...new Set(data.markers.filter((m) => typeof m === "number" && Number.isFinite(m) && m >= 0).map((m) => Math.round(m * 100) / 100))].sort((a, b) => a - b)
    : [];

  return {
    ...base,
    ...data,
    id: data.id || base.id,
    name: String(data.name || base.name),
    width: Math.round(clampNum(data.width, 64, 7680, base.width)),
    height: Math.round(clampNum(data.height, 64, 4320, base.height)),
    fps: Math.round(clampNum(data.fps, 1, 120, base.fps)),
    background: typeof data.background === "string" && data.background ? data.background : base.background,
    masterVolume: clampNum(data.masterVolume, 0, 1, base.masterVolume),
    tracks,
    clips,
    markers,
    updatedAt: typeof data.updatedAt === "number" ? data.updatedAt : Date.now(),
  };
}
