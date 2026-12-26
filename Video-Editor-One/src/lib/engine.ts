import { AudioBufferSource, BufferTarget, CanvasSource, Mp4OutputFormat, Output, Quality, WebMOutputFormat, canEncodeAudio } from "mediabunny";
import { projectDuration, store } from "../store";
import type { Asset, Clip, Project, Transition } from "../types";

type Media = { el: HTMLMediaElement; gain: GainNode | null; src: MediaElementAudioSourceNode | null; url: string };
export type Box = { cx: number; cy: number; w: number; h: number; rot: number };

/** Ekspor frame-akurat (WebCodecs) hanya tersedia bila browser punya encoder video. */
export function webCodecsSupported(): boolean {
  const g = globalThis as unknown as { VideoEncoder?: unknown; VideoFrame?: unknown };
  return typeof g.VideoEncoder === "function" && typeof g.VideoFrame === "function";
}

/** Pesan singkat ke UI tanpa membuat ketergantungan melingkar ke actions.ts. */
function notify(detail: string) {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("toast", { detail }));
}

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
export const isActive = (c: Clip, t: number) => t >= c.start && t < c.start + c.duration;

function envelope(c: Clip, local: number) {
  let a = 1;
  if (c.fadeIn > 0) a = Math.min(a, local / c.fadeIn);
  if (c.fadeOut > 0) a = Math.min(a, (c.duration - local) / c.fadeOut);
  return clamp(a, 0, 1);
}

const measureCtx = document.createElement("canvas").getContext("2d")!;
const fontOf = (c: Clip) => `${c.italic ? "italic " : ""}${c.bold ? "bold " : ""}${c.fontSize}px ${c.font}, sans-serif`;

function textMetrics(c: Clip) {
  measureCtx.font = fontOf(c);
  const lines = c.text.split("\n");
  const w = Math.max(10, ...lines.map((l) => measureCtx.measureText(l).width));
  const lh = c.fontSize * 1.2;
  return { lines, w, lh, h: lines.length * lh };
}

class Engine {
  time = 0;
  playing = false;
  loop = false;
  exporting = false;
  /** true saat ekspor frame-akurat: loop pratinjau berhenti menyentuh media/kanvas. */
  private hold = false;
  private canvas: HTMLCanvasElement | null = null;
  private overlay: HTMLCanvasElement | null = null;
  private media = new Map<string, Media>();
  private images = new Map<string, HTMLImageElement>();
  private ac: AudioContext | null = null;
  private master: GainNode | null = null;
  private listeners = new Set<() => void>();
  private lastTick = 0;
  private raf = 0;
  private chromaCanvas = document.createElement("canvas");
  private onExportEnd: (() => void) | null = null;

  attach(canvas: HTMLCanvasElement, overlay: HTMLCanvasElement) {
    this.canvas = canvas;
    this.overlay = overlay;
    cancelAnimationFrame(this.raf);
    this.lastTick = performance.now();
    this.raf = requestAnimationFrame(this.tick);
    return () => {
      cancelAnimationFrame(this.raf);
      this.pause();
    };
  }

  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => { this.listeners.delete(l); };
  };
  private emit() { this.listeners.forEach((l) => l()); }

  private audio() {
    if (!this.ac) {
      this.ac = new AudioContext();
      this.master = this.ac.createGain();
      this.master.connect(this.ac.destination);
    }
    return this.ac;
  }

  play() {
    if (this.playing) return;
    const dur = projectDuration(store.get().project);
    if (dur <= 0) return;
    if (this.time >= dur - 0.02) this.time = 0;
    this.audio().resume();
    this.playing = true;
    this.lastTick = performance.now();
    this.emit();
  }

  pause() {
    this.playing = false;
    this.media.forEach((m) => m.el.pause());
    this.emit();
  }

  toggle() {
    if (this.playing) this.pause();
    else this.play();
  }

  seek(t: number) {
    this.time = Math.max(0, t);
    this.emit();
  }

  private tick = (now: number) => {
    const dt = Math.min(0.25, (now - this.lastTick) / 1000);
    this.lastTick = now;
    const project = store.get().project;
    if (this.playing) {
      // Saat ekspor, tahan jam bila ada video yang masih buffering agar tidak patah.
      const stalled = this.exporting && [...this.media.values()].some((m) => !m.el.paused && (m.el.seeking || m.el.readyState < 2));
      if (!stalled) this.time += dt;
      const dur = projectDuration(project);
      if (this.time >= dur) {
        this.time = dur;
        if (this.exporting) this.onExportEnd?.();
        else if (this.loop) this.time = 0;
        else this.pause();
      }
      this.emit();
    }
    try {
      if (!this.hold) {
        this.sync(project);
        this.render(project);
      }
    } catch (e) {
      console.error(e);
    }
    this.raf = requestAnimationFrame(this.tick);
  };

  private getMedia(c: Clip, asset: Asset): Media {
    let m = this.media.get(c.id);
    if (m && m.url === asset.url) return m;
    if (m) this.dispose(c.id);
    const el = document.createElement(asset.type === "audio" || c.type === "audio" ? "audio" : "video") as HTMLMediaElement;
    el.preload = "auto";
    // Media tautan yang servernya mengirim CORS: minta mode anonim agar kanvas tidak tercemar saat ekspor.
    if (asset.streamed && asset.corsOk && /^https?:/i.test(asset.url)) el.crossOrigin = "anonymous";
    el.src = asset.url;
    (el as HTMLVideoElement).playsInline = true;
    let gain: GainNode | null = null;
    let src: MediaElementAudioSourceNode | null = null;
    try {
      const ac = this.audio();
      src = ac.createMediaElementSource(el);
      gain = ac.createGain();
      src.connect(gain).connect(this.master!);
    } catch { /* fallback ke volume elemen */ }
    m = { el, gain, src, url: asset.url };
    this.media.set(c.id, m);
    return m;
  }

  private dispose(id: string) {
    const m = this.media.get(id);
    if (!m) return;
    m.el.pause();
    m.src?.disconnect();
    m.gain?.disconnect();
    m.el.removeAttribute("src");
    m.el.load();
    this.media.delete(id);
  }

  private sync(p: Project) {
    const assets = new Map(store.get().assets.map((a) => [a.id, a]));
    const alive = new Set<string>();
    if (this.master) this.master.gain.value = p.masterVolume;
    for (const c of p.clips) {
      if (c.type !== "video" && c.type !== "audio") continue;
      const asset = assets.get(c.assetId!);
      if (!asset) continue;
      const near = this.time >= c.start - 1.5 && this.time < c.start + c.duration + 0.5;
      if (!near) continue;
      alive.add(c.id);
      const { el, gain } = this.getMedia(c, asset);
      const track = p.tracks.find((t) => t.id === c.trackId);
      const active = isActive(c, this.time);
      const local = this.time - c.start;
      const vol = !active || c.muted || track?.muted ? 0 : c.volume * envelope(c, local);
      if (gain) gain.gain.value = vol;
      else el.volume = clamp(vol * p.masterVolume, 0, 1);
      el.playbackRate = clamp(c.speed, 0.0625, 16);
      const target = clamp(c.inPoint + Math.max(0, local) * c.speed, 0, Math.max(0, asset.duration - 0.01));
      if (this.playing && active) {
        if (el.paused && !el.ended) {
          if (Math.abs(el.currentTime - target) > 0.08) el.currentTime = target;
          el.play().catch(() => {});
        } else if (!el.seeking && Math.abs(el.currentTime - target) > 0.3 * Math.max(1, c.speed)) {
          el.currentTime = target;
        }
      } else {
        if (!el.paused) el.pause();
        if (!el.seeking && Math.abs(el.currentTime - target) > 0.03) el.currentTime = target;
      }
    }
    for (const id of [...this.media.keys()]) if (!alive.has(id)) this.dispose(id);
  }

  private image(url: string, cors = false) {
    const key = cors ? `cors:${url}` : url;
    let img = this.images.get(key);
    if (!img) {
      img = new Image();
      if (cors && /^https?:/i.test(url)) img.crossOrigin = "anonymous";
      img.src = url;
      this.images.set(key, img);
    }
    return img;
  }

  private source(c: Clip): { src: CanvasImageSource; w: number; h: number } | null {
    const asset = store.get().assets.find((a) => a.id === c.assetId);
    if (!asset) return null;
    if (c.type === "image") {
      const img = this.image(asset.url, !!asset.streamed && asset.corsOk === true);
      return img.complete && img.naturalWidth ? { src: img, w: asset.width, h: asset.height } : null;
    }
    const el = this.media.get(c.id)?.el as HTMLVideoElement | undefined;
    return el && el.readyState >= 2 && el.videoWidth ? { src: el, w: el.videoWidth, h: el.videoHeight } : null;
  }

  /** Ukuran dan posisi klip pada koordinat proyek (tanpa animasi). */
  getBox(c: Clip, p: Project): Box | null {
    let w = p.width, h = p.height;
    if (c.type === "audio") return null;
    if (c.type === "text") {
      const m = textMetrics(c);
      w = m.w + c.fontSize * 0.6;
      h = m.h + c.fontSize * 0.3;
    } else if (c.type !== "color") {
      const a = store.get().assets.find((x) => x.id === c.assetId);
      if (!a) return null;
      const sw = (a.width || p.width) * Math.max(0.01, 1 - (c.crop.left + c.crop.right) / 100);
      const sh = (a.height || p.height) * Math.max(0.01, 1 - (c.crop.top + c.crop.bottom) / 100);
      if (c.fit !== "stretch") {
        const k = (c.fit === "cover" ? Math.max : Math.min)(p.width / sw, p.height / sh);
        w = sw * k;
        h = sh * k;
      }
    }
    return { cx: p.width / 2 + c.x, cy: p.height / 2 + c.y, w: w * c.scale, h: h * c.scale, rot: c.rotation };
  }

  private render(p: Project) {
    const canvas = this.canvas;
    if (!canvas) return;
    if (!this.exporting && (canvas.width !== p.width || canvas.height !== p.height)) {
      canvas.width = p.width;
      canvas.height = p.height;
    }
    const ctx = canvas.getContext("2d")!;
    ctx.setTransform(canvas.width / p.width, 0, 0, canvas.height / p.height, 0, 0);
    ctx.fillStyle = p.background;
    ctx.fillRect(0, 0, p.width, p.height);
    for (let i = p.tracks.length - 1; i >= 0; i--) {
      const track = p.tracks[i];
      if (track.hidden || track.kind !== "visual") continue;
      p.clips
        .filter((c) => c.trackId === track.id && isActive(c, this.time))
        .sort((a, b) => a.start - b.start)
        .forEach((c) => this.drawClip(ctx, c, p));
    }
    this.drawOverlay(p);
  }

  private drawOverlay(p: Project) {
    const o = this.overlay;
    if (!o) return;
    if (o.width !== p.width || o.height !== p.height) {
      o.width = p.width;
      o.height = p.height;
    }
    const ctx = o.getContext("2d")!;
    ctx.clearRect(0, 0, o.width, o.height);
    if (this.playing) return;
    for (const c of p.clips) {
      if (!store.get().selected.includes(c.id) || !isActive(c, this.time)) continue;
      const b = this.getBox(c, p);
      if (!b) continue;
      ctx.save();
      ctx.translate(b.cx, b.cy);
      ctx.rotate((b.rot * Math.PI) / 180);
      const lw = Math.max(2, p.width / 400);
      ctx.strokeStyle = "#a78bfa";
      ctx.lineWidth = lw;
      ctx.strokeRect(-b.w / 2, -b.h / 2, b.w, b.h);
      ctx.fillStyle = "#fff";
      for (const [x, y] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) ctx.fillRect((x * b.w) / 2 - lw * 2.5, (y * b.h) / 2 - lw * 2.5, lw * 5, lw * 5);
      ctx.restore();
    }
  }

  private drawClip(ctx: CanvasRenderingContext2D, c: Clip, p: Project) {
    const box = this.getBox(c, p);
    if (!box) return;
    const local = this.time - c.start;
    const progress = local / c.duration;
    let { cx, cy, rot } = box;
    let s = 1;
    let alpha = c.opacity * envelope(c, local);
    let blur = c.filters.blur;
    let wipe = 1;
    let circle = 1;
    let iris = 1;
    let glitch = 0;
    let flash = 0;
    let hueShift = 0;

    const applyTransition = (type: Transition, t: number) => {
      // t: 0 = tak terlihat, 1 = penuh
      const e = 1 - Math.pow(1 - clamp(t, 0, 1), 3);
      if (e >= 1) return;
      const inv = 1 - e;
      switch (type) {
        case "fade": alpha *= e; break;
        case "slide-left": cx += inv * p.width; break;
        case "slide-right": cx -= inv * p.width; break;
        case "slide-up": cy += inv * p.height; break;
        case "slide-down": cy -= inv * p.height; break;
        case "zoom": s *= 0.3 + 0.7 * e; alpha *= e; break;
        case "wipe": wipe *= e; break;
        case "circle": circle *= e; break;
        case "blur": blur += inv * 30; alpha *= e; break;
        case "spin": rot += inv * 180; s *= e; break;
        // Transisi baru
        case "glitch": glitch = Math.max(glitch, inv); alpha *= 0.3 + 0.7 * e; break;
        case "whip": blur += inv * 45; cx += inv * p.width * 0.55; alpha *= e; break;
        case "flash": flash = Math.max(flash, inv); alpha *= e; break;
        case "blur-zoom": blur += inv * 24; s *= 1 + inv * 1.1; alpha *= e; break;
        case "swing": rot += Math.sin(inv * Math.PI) * 16; alpha *= e; s *= 0.7 + 0.3 * e; break;
        case "iris": iris = Math.min(iris, Math.max(0.02, e)); break;
      }
    };
    if (c.transitionDur > 0) {
      applyTransition(c.transitionIn, local / c.transitionDur);
      applyTransition(c.transitionOut, (c.duration - local) / c.transitionDur);
    }
    switch (c.motion) {
      case "zoom-in": s *= 1 + 0.25 * progress; break;
      case "zoom-out": s *= 1.25 - 0.25 * progress; break;
      case "pan-left": s *= 1.2; cx += (0.5 - progress) * box.w * 0.18; break;
      case "pan-right": s *= 1.2; cx += (progress - 0.5) * box.w * 0.18; break;
      case "shake": cx += Math.sin(local * 50) * p.width * 0.006; cy += Math.cos(local * 41) * p.height * 0.008; break;
      case "pulse": s *= 1 + 0.06 * Math.sin(local * Math.PI * 3); break;
      // Gerak baru
      case "float": cy += Math.sin(local * 2.2) * p.height * 0.012; break;
      case "orbit": cx += Math.cos(local * 1.6) * p.width * 0.022; cy += Math.sin(local * 1.6) * p.height * 0.022; break;
      case "ken-burns": s *= 1 + 0.18 * progress; cx += (progress - 0.5) * box.w * 0.12; cy += (0.5 - progress) * box.h * 0.09; break;
      case "wiggle": rot += Math.sin(local * 6) * 3.5; break;
    }
    if (glitch > 0) {
      const j = glitch * p.width * 0.018;
      cx += (Math.random() - 0.5) * j * 2;
      cy += (Math.random() - 0.5) * j;
      hueShift = (Math.random() - 0.5) * glitch * 90;
    }
    if (alpha <= 0) return;

    ctx.save();
    if (wipe < 1) { ctx.beginPath(); ctx.rect(0, 0, p.width * wipe, p.height); ctx.clip(); }
    if (circle < 1) { ctx.beginPath(); ctx.arc(p.width / 2, p.height / 2, (Math.hypot(p.width, p.height) / 2) * circle, 0, Math.PI * 2); ctx.clip(); }
    ctx.globalAlpha = clamp(alpha, 0, 1);
    ctx.globalCompositeOperation = c.blend;
    ctx.translate(cx, cy);
    ctx.rotate((rot * Math.PI) / 180);
    ctx.scale(s * (c.flipH ? -1 : 1), s * (c.flipV ? -1 : 1));
    const f = c.filters;
    const fx = [
      f.brightness !== 100 && `brightness(${f.brightness}%)`,
      f.contrast !== 100 && `contrast(${f.contrast}%)`,
      f.saturate !== 100 && `saturate(${f.saturate}%)`,
      (f.hue !== 0 || hueShift !== 0) && `hue-rotate(${f.hue + hueShift}deg)`,
      blur > 0 && `blur(${blur}px)`,
      f.grayscale > 0 && `grayscale(${f.grayscale}%)`,
      f.sepia > 0 && `sepia(${f.sepia}%)`,
      f.invert > 0 && `invert(${f.invert}%)`,
    ].filter(Boolean).join(" ");
    if (fx) ctx.filter = fx;
    const { w, h } = box;
    const path = () => {
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(-w / 2, -h / 2, w, h, (c.radius / 100) * Math.min(w, h));
      else ctx.rect(-w / 2, -h / 2, w, h);
    };
    if (iris < 1) { ctx.beginPath(); ctx.arc(0, 0, (Math.hypot(w, h) / 2) * iris, 0, Math.PI * 2); ctx.clip(); }

    if (c.type === "text") this.drawText(ctx, c, local);
    else {
      if (c.radius > 0) { path(); ctx.clip(); }
      if (c.type === "color") {
        if (c.color2) {
          const g = ctx.createLinearGradient(-w / 2, -h / 2, w / 2, h / 2);
          g.addColorStop(0, c.color);
          g.addColorStop(1, c.color2);
          ctx.fillStyle = g;
        } else ctx.fillStyle = c.color;
        ctx.fillRect(-w / 2, -h / 2, w, h);
      } else {
        const m = this.source(c);
        if (m) {
          const sx = (m.w * c.crop.left) / 100, sy = (m.h * c.crop.top) / 100;
          const sw = Math.max(1, m.w * (1 - (c.crop.left + c.crop.right) / 100));
          const sh = Math.max(1, m.h * (1 - (c.crop.top + c.crop.bottom) / 100));
          if (c.chroma.enabled) ctx.drawImage(this.keyed(m.src, sx, sy, sw, sh, c), -w / 2, -h / 2, w, h);
          else ctx.drawImage(m.src, sx, sy, sw, sh, -w / 2, -h / 2, w, h);
          // Glitch: salinan merah/cyan bergeser (aberasi kromatik).
          if (glitch > 0.02) {
            const off = glitch * Math.max(6, w * 0.025);
            ctx.save();
            ctx.globalCompositeOperation = "screen";
            ctx.globalAlpha = clamp(alpha, 0, 1) * glitch * 0.55;
            ctx.filter = "hue-rotate(-140deg)";
            ctx.drawImage(m.src, sx, sy, sw, sh, -w / 2 - off, -h / 2, w, h);
            ctx.filter = "hue-rotate(160deg)";
            ctx.drawImage(m.src, sx, sy, sw, sh, -w / 2 + off, -h / 2, w, h);
            ctx.restore();
          }
        }
      }
      if (c.vignette > 0) {
        ctx.filter = "none";
        const g = ctx.createRadialGradient(0, 0, Math.min(w, h) * 0.25, 0, 0, Math.hypot(w, h) / 2);
        g.addColorStop(0, "rgba(0,0,0,0)");
        g.addColorStop(1, `rgba(0,0,0,${c.vignette / 100})`);
        ctx.fillStyle = g;
        ctx.fillRect(-w / 2, -h / 2, w, h);
      }
    }
    if (flash > 0) {
      ctx.filter = "none";
      ctx.fillStyle = `rgba(255,255,255,${clamp(flash * 0.85, 0, 1)})`;
      ctx.fillRect(-w / 2, -h / 2, w, h);
    }
    ctx.restore();
  }

  private keyed(src: CanvasImageSource, sx: number, sy: number, sw: number, sh: number, c: Clip) {
    const cv = this.chromaCanvas;
    const k = Math.min(1, 960 / sw);
    cv.width = Math.max(1, Math.round(sw * k));
    cv.height = Math.max(1, Math.round(sh * k));
    const cx = cv.getContext("2d", { willReadFrequently: true })!;
    cx.drawImage(src, sx, sy, sw, sh, 0, 0, cv.width, cv.height);
    const img = cx.getImageData(0, 0, cv.width, cv.height);
    const d = img.data;
    const n = parseInt(c.chroma.color.slice(1), 16);
    const r = n >> 16, g = (n >> 8) & 255, b = n & 255;
    const tol = c.chroma.tolerance;
    for (let i = 0; i < d.length; i += 4) {
      const dist = Math.hypot(d[i] - r, d[i + 1] - g, d[i + 2] - b);
      if (dist < tol) d[i + 3] = 0;
      else if (dist < tol + 40) d[i + 3] = (d[i + 3] * (dist - tol)) / 40;
    }
    cx.putImageData(img, 0, 0);
    return cv;
  }

  private drawText(ctx: CanvasRenderingContext2D, c: Clip, local: number) {
    const m = textMetrics(c);
    ctx.scale(c.scale, c.scale);
    ctx.font = fontOf(c);
    ctx.textBaseline = "middle";
    ctx.textAlign = "left";
    if (c.textBgOpacity > 0) {
      const a = ctx.globalAlpha;
      ctx.globalAlpha = a * c.textBgOpacity;
      ctx.fillStyle = c.textBg;
      ctx.beginPath();
      const bw = m.w + c.fontSize * 0.6, bh = m.h + c.fontSize * 0.3;
      if (ctx.roundRect) ctx.roundRect(-bw / 2, -bh / 2, bw, bh, c.fontSize * 0.2);
      else ctx.rect(-bw / 2, -bh / 2, bw, bh);
      ctx.fill();
      ctx.globalAlpha = a;
    }
    let remaining = c.motion === "typewriter" ? Math.floor((local / Math.max(0.1, c.duration * 0.6)) * c.text.length) : Infinity;
    m.lines.forEach((line, i) => {
      const lw = ctx.measureText(line).width;
      const x = c.align === "left" ? -m.w / 2 : c.align === "right" ? m.w / 2 - lw : -lw / 2;
      const y = -m.h / 2 + m.lh * (i + 0.5);
      const shown = remaining === Infinity ? line : line.slice(0, Math.max(0, remaining));
      remaining -= line.length + 1;
      ctx.shadowColor = "rgba(0,0,0,.7)";
      ctx.shadowBlur = c.shadow;
      ctx.shadowOffsetY = c.shadow / 3;
      if (c.strokeWidth > 0) {
        ctx.strokeStyle = c.strokeColor;
        ctx.lineWidth = c.strokeWidth * 2;
        ctx.lineJoin = "round";
        ctx.strokeText(shown, x, y);
        ctx.shadowColor = "transparent";
      }
      ctx.fillStyle = c.color;
      ctx.fillText(shown, x, y);
    });
  }

  snapshot(): Promise<Blob | null> {
    return new Promise((res) => {
      if (!this.canvas) return res(null);
      try {
        // Kanvas bisa tercemar bila media tautan dikirim tanpa header CORS.
        this.canvas.toBlob(res, "image/png");
      } catch {
        res(null);
      }
    });
  }

  /** Gambar kecil frame saat ini, dipakai sebagai sampul proyek. */
  poster(): string | undefined {
    const cv = this.canvas;
    if (!cv || !cv.width) return;
    const c = document.createElement("canvas");
    c.width = 176;
    c.height = Math.max(1, Math.round((cv.height / cv.width) * 176));
    c.getContext("2d")!.drawImage(cv, 0, 0, c.width, c.height);
    try { return c.toDataURL("image/jpeg", 0.6); } catch { return; }
  }

  /** Render real-time ke MediaRecorder. */
  async export(opts: { mime: string; height: number; fps: number; bitrate: number; from: number; to: number; audioOnly: boolean }, onProgress: (v: number) => void, signal: AbortSignal): Promise<Blob | null> {
    const canvas = this.canvas!;
    const p = store.get().project;
    this.pause();
    this.exporting = true;
    const prevTime = this.time;
    let dest: MediaStreamAudioDestinationNode | null = null;
    let stream: MediaStream | null = null;
    try {
      const ac = this.audio();
      await ac.resume();
      const even = (n: number) => Math.round(n / 2) * 2;
      canvas.height = even(opts.height);
      canvas.width = even((opts.height * p.width) / p.height);
      this.time = opts.from;
      await new Promise((r) => setTimeout(r, 700)); // beri waktu seek & decode
      dest = ac.createMediaStreamDestination();
      this.master!.connect(dest);
      stream = opts.audioOnly ? new MediaStream() : canvas.captureStream(opts.fps);
      dest.stream.getAudioTracks().forEach((t) => stream!.addTrack(t));
      const rec = new MediaRecorder(stream, { mimeType: opts.mime, videoBitsPerSecond: opts.bitrate, audioBitsPerSecond: 192000 });
      const chunks: Blob[] = [];
      rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
      const stopped = new Promise((r) => (rec.onstop = r));
      if (signal.aborted) return null;
      rec.start(500);
      await new Promise<void>((resolve) => {
        const off = this.subscribe(() => onProgress(clamp((this.time - opts.from) / (opts.to - opts.from), 0, 1)));
        const done = () => { clearInterval(watch); off(); this.onExportEnd = null; resolve(); };
        const watch = setInterval(() => { if (this.time >= opts.to || signal.aborted) done(); }, 30);
        this.onExportEnd = done;
        this.playing = true;
        this.lastTick = performance.now();
      });
      rec.stop();
      await stopped;
      return signal.aborted ? null : new Blob(chunks, { type: opts.mime.split(";")[0] });
    } finally {
      if (dest) this.master?.disconnect(dest);
      stream?.getTracks().forEach((t) => t.stop());
      this.exporting = false;
      this.pause();
      this.seek(prevTime);
    }
  }

  /* ------------------------------------------------------------------ *
   * Ekspor frame-akurat (WebCodecs + mediabunny):
   * frame dirender satu per satu, audio dimix offline.
   * ------------------------------------------------------------------ */

  /**
   * Ekspor non-real-time: setiap frame dicari secara presisi lalu diumpankan ke encoder WebCodecs.
   * Tidak ada frame yang terlewat, dan hasilnya tidak bergantung pada kecepatan tab.
   */
  async exportFrames(opts: FrameExportOptions, onProgress: (p: FrameExportProgress) => void, signal: AbortSignal): Promise<Blob | null> {
    const canvas = this.canvas;
    if (!canvas) throw new Error("Kanvas pratinjau belum siap");
    if (!(opts.to - opts.from > 0.02)) throw new Error("Rentang ekspor kosong");
    if (this.exporting) throw new Error("Ekspor lain sedang berjalan");
    const project = store.get().project;
    const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
    this.pause();
    const prevTime = this.time;
    const prevHold = this.hold;
    this.hold = true;
    this.exporting = true;
    try {
      const audioBitrate = Math.max(64000, opts.audioBitrate ?? 192000);

      /* ---- 1. Mix audio offline (semua trek yang terdengar) ---- */
      const mixes = await this.renderAudioMix(project, opts.from, opts.to).catch((e) => {
        console.warn("Mix audio gagal", e);
        notify("Mix audio gagal dibuat — ekspor dilanjutkan tanpa suara");
        return [] as AudioBuffer[];
      });
      const head = mixes[0];
      if (!head && this.hasAudibleClips(project, opts.from, opts.to)) {
        notify("Audio proyek ini tidak bisa dimix offline — pakai mode Real-time bila suara harus ikut terekam");
      }
      let audioCodec: "aac" | "opus" | null = null;
      if (head) {
        const ok = await canEncodeAudio(opts.audioCodec, { numberOfChannels: head.numberOfChannels, sampleRate: head.sampleRate, bitrate: audioBitrate }).catch(() => false);
        if (ok) audioCodec = opts.audioCodec;
        else notify(`Browser tidak bisa mengenkode audio ${opts.audioCodec.toUpperCase()} — ekspor tanpa suara`);
      }

      /* ---- 2. Siapkan keluaran ---- */
      const target = new BufferTarget();
      const format = opts.container === "mp4" ? new Mp4OutputFormat({ fastStart: "in-memory" }) : new WebMOutputFormat();
      const out = new Output({ format, target });
      const total = opts.video ? Math.max(1, Math.round((opts.to - opts.from) * opts.fps)) : 0;
      let videoSource: CanvasSource | null = null;
      let audioSource: AudioBufferSource | null = null;

      if (opts.video) {
        canvas.width = even(opts.width);
        canvas.height = even(opts.height);
        videoSource = new CanvasSource(canvas, {
          codec: opts.videoCodec,
          quality: new Quality({ bitrate: Math.max(250000, Math.round(opts.bitrate)) }),
          keyFrameInterval: 2,
        });
        out.addVideoTrack(videoSource, { frameRate: opts.fps });
      }
      if (head && audioCodec) {
        audioSource = new AudioBufferSource({ codec: audioCodec, quality: new Quality({ bitrate: audioBitrate }) });
        out.addAudioTrack(audioSource);
      }
      if (!videoSource && !audioSource) throw new Error("Tidak ada trek yang bisa diekspor");

      /* ---- 3. Render ---- */
      try {
        await out.start();
        if (audioSource) {
          // Buffer berikutnya disambung tepat setelah buffer sebelumnya → potongan tetap presisi.
          for (const chunk of mixes) await audioSource.add(chunk);
          audioSource.close();
        }
        if (videoSource) {
          const started = performance.now();
          let lastReport = -1000;
          const report = (i: number) => {
            const now = performance.now();
            if (i < total && now - lastReport < 120) return;
            lastReport = now;
            const elapsed = (now - started) / 1000;
            onProgress({ progress: i / total, frame: i, total, renderFps: elapsed > 0.2 ? i / elapsed : 0, elapsed, audio: !!audioSource });
          };
          report(0);
          for (let i = 0; i < total; i++) {
            if (signal.aborted) { await out.cancel().catch(() => undefined); return null; }
            const t = opts.from + i / opts.fps;
            this.time = t;
            await this.prepareFrame(project, t);
            this.render(project);
            await videoSource.add(i / opts.fps, 1 / opts.fps);
            report(i + 1);
          }
          videoSource.close();
        } else {
          onProgress({ progress: 1, frame: 0, total: 0, renderFps: 0, elapsed: 0, audio: true });
        }
        if (signal.aborted) { await out.cancel().catch(() => undefined); return null; }
        await out.finalize();
      } catch (e) {
        if (out.state === "started") await out.cancel().catch(() => undefined);
        throw e;
      }

      /* ---- 4. Selesai ---- */
      const buffer = target.buffer;
      if (!buffer) throw new Error("Hasil ekspor kosong");
      const mime = opts.container === "mp4" ? (opts.video ? "video/mp4" : "audio/mp4") : (opts.video ? "video/webm" : "audio/webm");
      return new Blob([buffer], { type: mime });
    } finally {
      this.hold = prevHold;
      this.exporting = false;
      this.pause();
      this.seek(prevTime);
    }
  }

  private hasAudibleClips(p: Project, from: number, to: number) {
    const tracks = new Map(p.tracks.map((t) => [t.id, t]));
    return p.clips.some((c) =>
      (c.type === "audio" || c.type === "video") && !!c.assetId && !c.muted && c.volume > 0 &&
      !tracks.get(c.trackId)?.muted && c.start < to && c.start + c.duration > from);
  }

  /** Cari posisi media yang tepat untuk satu frame lalu tunggu sampai siap digambar. */
  private async prepareFrame(p: Project, t: number) {
    const assets = new Map(store.get().assets.map((a) => [a.id, a]));
    const jobs: Promise<void>[] = [];
    for (const c of p.clips) {
      if (c.type !== "video" || !c.assetId || !isActive(c, t)) continue;
      const asset = assets.get(c.assetId);
      if (!asset) continue;
      const { el } = this.getMedia(c, asset);
      const target = clamp(c.inPoint + (t - c.start) * c.speed, 0, Math.max(0, asset.duration - 0.03));
      if (!el.paused) el.pause();
      jobs.push(this.seekMedia(el, target));
    }
    if (jobs.length) await Promise.race([Promise.all(jobs), new Promise((r) => setTimeout(r, 6000))]);
  }

  /** Tunggu metadata dan `seeked` pada elemen media; gagal pun tidak memblokir ekspor. */
  private async seekMedia(el: HTMLMediaElement, target: number): Promise<void> {
    if (el.readyState < 2) {
      await new Promise<void>((resolve) => {
        let settled = false;
        const done = () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          el.removeEventListener("loadeddata", done);
          el.removeEventListener("canplay", done);
          el.removeEventListener("error", done);
          resolve();
        };
        const timer = setTimeout(done, 4000);
        el.addEventListener("loadeddata", done);
        el.addEventListener("canplay", done);
        el.addEventListener("error", done);
      });
    }
    if (Math.abs(el.currentTime - target) < 0.0005) return;
    await new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        el.removeEventListener("seeked", done);
        el.removeEventListener("error", done);
        resolve();
      };
      const timer = setTimeout(done, 3000);
      el.addEventListener("seeked", done);
      el.addEventListener("error", done);
      try { el.currentTime = Math.max(0, target); } catch { done(); }
    });
  }

  /**
   * Mix semua klip audio + audio video memakai OfflineAudioContext, lengkap dengan kecepatan,
   * volume, fade, dan volume utama — tanpa real-time. Hasilnya berupa potongan `CHUNK` detik
   * agar proyek panjang tidak menghabiskan memori; potongan disambung berurutan oleh pemanggil.
   */
  private async renderAudioMix(p: Project, from: number, to: number): Promise<AudioBuffer[]> {
    const assets = new Map(store.get().assets.map((a) => [a.id, a]));
    const tracks = new Map(p.tracks.map((t) => [t.id, t]));
    const clips = p.clips.filter((c) => {
      if (c.type !== "audio" && c.type !== "video") return false;
      if (!c.assetId || c.muted || c.volume <= 0) return false;
      if (tracks.get(c.trackId)?.muted) return false;
      return c.start < to - 0.001 && c.start + c.duration > from + 0.001;
    });
    if (!clips.length) return [];

    const SR = 48000;
    const CHUNK = 60;
    const decodeCtx = new OfflineAudioContext(2, 1, SR);
    const cache = new Map<string, AudioBuffer | null>();
    const out: AudioBuffer[] = [];

    for (let chunkStart = from; chunkStart < to - 0.0005; chunkStart += CHUNK) {
      const chunkEnd = Math.min(to, chunkStart + CHUNK);
      const seconds = chunkEnd - chunkStart;
      if (seconds < 0.01) break;
      const offline = new OfflineAudioContext(2, Math.max(1, Math.ceil(seconds * SR)), SR);

      for (const c of clips) {
        if (c.start >= chunkEnd - 0.001 || c.start + c.duration <= chunkStart + 0.001) continue;
        const asset = assets.get(c.assetId!);
        if (!asset) continue;
        if (!cache.has(asset.id)) {
          let buf: AudioBuffer | null = null;
          if (!asset.blob?.size) {
            // Media yang hanya diputar dari tautan tidak punya salinan lokal untuk didekode.
            notify(`Audio "${asset.name}" diputar langsung dari tautan — simpan salinan lokal (⬇) atau pakai mode Real-time agar masuk mix`);
          } else try {
            buf = await decodeCtx.decodeAudioData(await asset.blob.arrayBuffer());
          } catch {
            buf = null;
            // Video tanpa trek suara (atau berkas raksasa tanpa data gelombang) tidak perlu dikeluhkan.
            if (asset.peaks?.length) notify(`Audio "${asset.name}" tidak bisa didekode untuk mix offline — coba mode Real-time`);
          }
          cache.set(asset.id, buf);
        }
        const buf = cache.get(asset.id);
        if (!buf) continue;

        const rate = clamp(c.speed, 0.0625, 16);
        const start = c.start, end = c.start + c.duration;
        const t0 = Math.max(start, chunkStart), t1 = Math.min(end, chunkEnd);
        const outDur = t1 - t0;
        if (outDur <= 0.005) continue;
        const offset = Math.max(0, c.inPoint + (t0 - start) * rate);
        if (offset >= buf.duration - 0.002) continue;

        const when = t0 - chunkStart;
        const src = offline.createBufferSource();
        src.buffer = buf;
        src.playbackRate.value = rate;

        const gain = offline.createGain();
        const base = clamp(c.volume, 0, 4) * clamp(p.masterVolume, 0, 1);
        // Amplop fade linear sepotong-sepotong: cukup hitung nilainya di titik patah.
        const fi = Math.max(0, c.fadeIn), fo = Math.max(0, c.fadeOut);
        const times = new Set<number>([t0, t1]);
        if (fi > 0) times.add(clamp(start + fi, t0, t1));
        if (fo > 0) times.add(clamp(end - fo, t0, t1));
        if (fi > 0 && fo > 0 && fi + fo > c.duration) times.add(clamp(start + (c.duration * fi) / (fi + fo), t0, t1));
        [...times].sort((a, b) => a - b).forEach((pt, i) => {
          const v = base * clamp(envelope(c, pt - start), 0, 1);
          if (i === 0) gain.gain.setValueAtTime(v, Math.max(0, pt - chunkStart));
          else gain.gain.linearRampToValueAtTime(v, Math.max(0, pt - chunkStart));
        });

        src.connect(gain).connect(offline.destination);
        src.start(when, offset);
        src.stop(when + outDur);
      }

      // Potongan tanpa audio tetap dirender (hening) agar waktu potongan berikutnya tidak bergeser.
      out.push(await offline.startRendering());
    }
    return out;
  }
}

export type FrameExportOptions = {
  container: "mp4" | "webm";
  /** false = audio saja (tanpa trek video). */
  video: boolean;
  videoCodec: "avc" | "vp9" | "vp8";
  audioCodec: "aac" | "opus";
  width: number;
  height: number;
  fps: number;
  /** Bitrate video (bit/detik). */
  bitrate: number;
  audioBitrate?: number;
  from: number;
  to: number;
};

export type FrameExportProgress = {
  progress: number;
  frame: number;
  total: number;
  renderFps: number;
  elapsed: number;
  audio: boolean;
};

export const engine = new Engine();
