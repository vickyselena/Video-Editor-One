export type ClipType = "video" | "image" | "audio" | "text" | "color";
export type TrackKind = "visual" | "audio";
export type Transition = "none" | "fade" | "slide-left" | "slide-right" | "slide-up" | "slide-down" | "zoom" | "wipe" | "circle" | "blur" | "spin" | "glitch" | "whip" | "flash" | "blur-zoom" | "swing" | "iris";
export type Motion = "none" | "zoom-in" | "zoom-out" | "pan-left" | "pan-right" | "shake" | "pulse" | "typewriter" | "float" | "orbit" | "ken-burns" | "wiggle";

export interface Filters {
  brightness: number;
  contrast: number;
  saturate: number;
  hue: number;
  blur: number;
  grayscale: number;
  sepia: number;
  invert: number;
}

export interface Clip {
  id: string;
  trackId: string;
  type: ClipType;
  name: string;
  assetId?: string;
  start: number;
  duration: number;
  inPoint: number;
  speed: number;
  volume: number;
  muted: boolean;
  fadeIn: number;
  fadeOut: number;
  transitionIn: Transition;
  transitionOut: Transition;
  transitionDur: number;
  motion: Motion;
  x: number;
  y: number;
  scale: number;
  rotation: number;
  opacity: number;
  flipH: boolean;
  flipV: boolean;
  fit: "contain" | "cover" | "stretch";
  crop: { left: number; right: number; top: number; bottom: number };
  radius: number;
  blend: GlobalCompositeOperation;
  filters: Filters;
  vignette: number;
  chroma: { enabled: boolean; color: string; tolerance: number };
  color: string;
  color2: string;
  text: string;
  font: string;
  fontSize: number;
  bold: boolean;
  italic: boolean;
  align: "left" | "center" | "right";
  strokeColor: string;
  strokeWidth: number;
  textBg: string;
  textBgOpacity: number;
  shadow: number;
}

export interface Track {
  id: string;
  name: string;
  kind: TrackKind;
  muted: boolean;
  hidden: boolean;
  locked: boolean;
}

export interface AssetMeta {
  id: string;
  name: string;
  type: "video" | "image" | "audio";
  size: number;
  duration: number;
  width: number;
  height: number;
  /** Asal media saat diimpor dari tautan (untuk pelacakan & muat ulang). */
  srcUrl?: string;
  /** true bila berkas tidak ikut diunduh — media diputar langsung dari URL. */
  streamed?: boolean;
  /** true bila server mengirim header CORS sehingga kanvas tidak tercemar (ekspor aman). */
  corsOk?: boolean;
}

export interface Asset extends AssetMeta {
  url: string;
  /** Berkosong untuk media yang diputar langsung dari tautan. */
  blob: Blob;
  thumb?: string;
  peaks?: number[];
}

export interface Project {
  id: string;
  name: string;
  updatedAt: number;
  width: number;
  height: number;
  fps: number;
  background: string;
  masterVolume: number;
  tracks: Track[]; // index 0 = lapisan paling atas
  clips: Clip[];
  markers: number[];
}
