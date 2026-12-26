import { store, uid } from "../store";
import type { Asset, AssetMeta } from "../types";
import { classify, explainError, fetchWithProgress, linkName, normalizeLink, prettySize, type LinkKind } from "./link";
import { db } from "./db";

export function download(blob: Blob, name: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}

export const safeName = (s: string) => s.replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "_") || "video";

/** Media yang tidak punya salinan lokal — hanya diputar dari URL. */
export const isStreamed = (a: Asset) => !!a.streamed || !a.blob?.size;

function detectType(file: File): Asset["type"] | null {
  if (file.type.startsWith("video/")) return "video";
  if (file.type.startsWith("audio/")) return "audio";
  if (file.type.startsWith("image/")) return "image";
  if (/\.(mp4|webm|mov|mkv|m4v|ogv)$/i.test(file.name)) return "video";
  if (/\.(mp3|wav|ogg|m4a|aac|flac)$/i.test(file.name)) return "audio";
  if (/\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i.test(file.name)) return "image";
  return null;
}

function once(el: EventTarget, ev: string, timeout = 8000) {
  return new Promise<void>((res, rej) => {
    const t = setTimeout(() => rej(new Error("Waktu habis membaca media")), timeout);
    el.addEventListener(ev, () => { clearTimeout(t); res(); }, { once: true });
    el.addEventListener("error", () => { clearTimeout(t); rej(new Error("Format tidak didukung browser")); }, { once: true });
  });
}

function toThumb(src: CanvasImageSource, w: number, h: number) {
  const c = document.createElement("canvas");
  c.height = 72;
  c.width = Math.max(1, Math.round((72 * w) / (h || 1)));
  c.getContext("2d")!.drawImage(src, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.7);
}

/** Aman untuk kanvas tercemar (gambar jarak jauh tanpa header CORS). */
function safeThumb(src: CanvasImageSource, w: number, h: number) {
  try {
    return toThumb(src, w, h);
  } catch {
    return undefined;
  }
}

async function probe(type: Asset["type"], url: string, cors = false, timeout = 8000) {
  if (type === "image") {
    const img = new Image();
    if (cors && /^https?:/i.test(url)) img.crossOrigin = "anonymous";
    img.src = url;
    await img.decode();
    const width = img.naturalWidth || 800;
    const height = img.naturalHeight || 600;
    return { duration: 5, width, height, thumb: safeThumb(img, width, height) };
  }
  const el = document.createElement(type);
  if (cors && /^https?:/i.test(url)) el.crossOrigin = "anonymous";
  el.preload = "auto";
  el.muted = true;
  const meta = once(el, "loadedmetadata", timeout);
  el.src = url;
  await meta;
  // Rekaman MediaRecorder sering berdurasi Infinity — paksa browser menghitungnya.
  if (!Number.isFinite(el.duration)) {
    const changed = once(el, "durationchange", timeout);
    el.currentTime = 1e101;
    await changed.catch(() => {});
    el.currentTime = 0;
  }
  const duration = Number.isFinite(el.duration) ? el.duration : 10;
  let width = 0, height = 0, thumb: string | undefined;
  if (el instanceof HTMLVideoElement) {
    width = el.videoWidth;
    height = el.videoHeight;
    try {
      const seeked = once(el, "seeked", timeout);
      el.currentTime = Math.min(1, duration / 3);
      await seeked;
      thumb = safeThumb(el, width, height);
    } catch { /* tanpa thumbnail */ }
  }
  el.removeAttribute("src");
  el.load();
  return { duration, width, height, thumb };
}

async function computePeaks(blob: Blob): Promise<number[] | undefined> {
  if (!blob?.size || blob.size > 150 * 1024 * 1024) return;
  const ctx = new AudioContext();
  try {
    const buf = await ctx.decodeAudioData(await blob.arrayBuffer());
    const data = buf.getChannelData(0);
    const n = Math.min(4000, Math.max(50, Math.ceil(buf.duration * 20)));
    const step = Math.floor(data.length / n) || 1;
    return Array.from({ length: n }, (_, i) => {
      let m = 0;
      for (let j = i * step; j < (i + 1) * step && j < data.length; j += 16) m = Math.max(m, Math.abs(data[j]));
      return m;
    });
  } catch {
    return;
  } finally {
    ctx.close();
  }
}

async function build(meta: AssetMeta, blob: Blob) {
  const url = URL.createObjectURL(blob);
  try {
    const info = await probe(meta.type, url);
    const asset: Asset = { ...meta, ...info, url, blob };
    store.addAsset(asset);
    if (meta.type !== "image") computePeaks(blob).then((peaks) => peaks && store.patchAsset(meta.id, { peaks }));
    return asset;
  } catch (e) {
    URL.revokeObjectURL(url);
    throw e;
  }
}

export async function importFile(file: File): Promise<Asset> {
  const type = detectType(file);
  if (!type) throw new Error(`${file.name}: jenis file tidak didukung`);
  const { assets, project } = store.get();
  // Tautkan ulang media yang hilang (mis. setelah membuka file proyek JSON).
  const missing = project.clips.find((c) => c.assetId && c.name === file.name && !assets.some((a) => a.id === c.assetId));
  const id = missing?.assetId ?? uid();
  const asset = await build({ id, name: file.name, type, size: file.size, duration: 0, width: 0, height: 0 }, file);
  db.saveAsset({ id, name: asset.name, type, size: asset.size, duration: asset.duration, width: asset.width, height: asset.height, blob: file })
    .catch(() => console.warn("Penyimpanan browser penuh, media tidak disimpan otomatis"));
  return asset;
}

/* ------------------------------------------------------------ dari tautan */

const kindToType = (k: LinkKind): Asset["type"] | null =>
  k === "video" || k === "audio" || k === "image" ? k : null;

export interface LinkProgress {
  phase: "menyiapkan" | "mengunduh" | "memeriksa" | "memutar langsung";
  received: number;
  total: number;
  note?: string;
}

export interface LinkOutcome {
  asset: Asset;
  /** "unduhan" = berkas tersimpan di perangkat; "putar" = diringankan langsung dari server. */
  mode: "unduhan" | "putar";
  url: string;
  note?: string;
}

/** Coba unduh; bila server menolak (tanpa CORS) putar langsung dari URL sebagai cadangan. */
export async function importLink(
  input: string,
  onProgress?: (p: LinkProgress) => void,
  signal?: AbortSignal,
): Promise<LinkOutcome> {
  const { url, note, host } = normalizeLink(input);
  if (!/^https?:\/\//i.test(url)) throw new Error("Tautan harus dimulai dengan http:// atau https://");
  if (!host) throw new Error("Tautan tidak valid");
  if (/(youtube\.com|youtu\.be|tiktok\.com|instagram\.com|facebook\.com|fb\.watch|x\.com)\//i.test(host)) {
    throw new Error(`${host} tidak mengizinkan pengambilan media langsung dari browser — unduh berkasnya lebih dulu, lalu gunakan menu "Impor media"`);
  }

  const guess = kindToType(classify(url));
  onProgress?.({ phase: "menyiapkan", received: 0, total: 0, note: note || "" });

  try {
    const { blob, name, mime } = await fetchWithProgress(
      url,
      (received, total) => onProgress?.({ phase: "mengunduh", received, total, note: note || "" }),
      signal,
    );
    const type = guess ?? kindToType(classify(url, mime));
    if (!type) throw new Error(`Jenis berkas dari ${host} tidak dikenal. Gunakan tautan langsung ke .mp4, .webm, .mp3, .wav, .png, .jpg, .webp, .gif, atau .avif`);
    const id = uid();
    onProgress?.({ phase: "memeriksa", received: blob.size, total: blob.size, note: note || "" });
    const asset = await build({ id, name: name || linkName(url), type, size: blob.size, duration: 0, width: 0, height: 0, srcUrl: url, corsOk: true }, blob);
    db.saveAsset({ id, name: asset.name, type, size: asset.size, duration: asset.duration, width: asset.width, height: asset.height, srcUrl: url, corsOk: true, blob })
      .catch(() => console.warn("Penyimpanan browser penuh, media tidak disimpan otomatis"));
    return { asset, mode: "unduhan", url, note };
  } catch (e) {
    if (signal?.aborted) throw e;
    // Batas ukuran & error format nyata bukan kasus CORS — laporkan apa adanya.
    const msg = e instanceof Error ? e.message : String(e);
    if (/melebihi|kosong|HTML|Jenis berkas|tidak didukung|Waktu habis/i.test(msg)) throw e;
    if (!guess) throw new Error(`${explainError(e)}. Tautan juga tidak dikenal sebagai berkas media, jadi tidak bisa diputar langsung`);
  }

  // --- cadangan: putar langsung dari URL tanpa menyalin berkas ke perangkat
  onProgress?.({ phase: "memutar langsung", received: 0, total: 0, note: "Server tidak mengirim header CORS" });
  const type = guess!;
  let info: Awaited<ReturnType<typeof probe>> | null = null;
  let corsOk = false;
  for (const cors of [true, false]) {
    try {
      info = await probe(type, url, cors, 20000);
      corsOk = cors;
      break;
    } catch (e) {
      if (!cors) throw new Error(`Tidak bisa diunduh (${explainError(e)}) dan tidak bisa diputar dari tautan ini`);
    }
  }
  const id = uid();
  const name = linkName(url);
  const asset: Asset = {
    id, name, type, size: 0, srcUrl: url, streamed: true, corsOk, url, blob: new Blob([]), ...info!,
    thumb: info!.thumb ?? (type === "image" ? url : undefined),
  };
  store.addAsset(asset);
  db.saveAsset({ id, name, type, size: 0, duration: asset.duration, width: asset.width, height: asset.height, srcUrl: url, streamed: true, corsOk, blob: new Blob([]) })
    .catch(() => {});
  return { asset, mode: "putar", url, note };
}

/** Lengkapi media yang tadinya hanya diputar menjadi salinan lokal (bisa mix offline & ekspor presisi). */
export async function upgradeAsset(id: string, onProgress?: (p: LinkProgress) => void) {
  const current = store.get().assets.find((a) => a.id === id);
  if (!current?.srcUrl) throw new Error("Media ini tidak punya tautan asal");
  store.removeAsset(id);
  try {
    const { blob, name, mime } = await fetchWithProgress(
      current.srcUrl,
      (received, total) => onProgress?.({ phase: "mengunduh", received, total }),
      undefined,
    );
    const type = kindToType(classify(current.srcUrl, mime)) ?? current.type;
    const asset = await build({ ...current, name: name || current.name, type, size: blob.size, streamed: false, corsOk: true }, blob);
    await db.saveAsset({ id: asset.id, name: asset.name, type: asset.type, size: asset.size, duration: asset.duration, width: asset.width, height: asset.height, srcUrl: current.srcUrl, corsOk: true, blob });
    return asset;
  } catch (e) {
    // Kembalikan seperti semula agar klip tidak kehilangan media.
    const url = current.srcUrl;
    const info = await probe(current.type, url, !!current.corsOk, 20000).catch(() => null);
    if (info) store.addAsset({ ...current, ...info, url, blob: new Blob([]) });
    else store.addAsset(current);
    throw e;
  }
}

export async function restoreAssets() {
  const list = await db.allAssets();
  for (const { blob, ...meta } of list) {
    if (!blob?.size && meta.srcUrl) {
      // Media tautan tanpa salinan lokal: bangun ulang langsung dari sumbernya.
      try {
        const url = normalizeLink(meta.srcUrl).url;
        const type = meta.type;
        for (const cors of [true, false]) {
          try {
            const info = await probe(type, url, cors, 20000);
            store.addAsset({ ...meta, ...info, url, blob: new Blob([]), streamed: true, corsOk: cors, thumb: info.thumb ?? (type === "image" ? url : undefined) });
            break;
          } catch (e) {
            if (!cors) console.warn("Media tautan gagal dimuat ulang", meta.srcUrl, e);
          }
        }
      } catch (e) {
        console.warn("Media tautan gagal dimuat ulang", meta.srcUrl, e);
      }
      continue;
    }
    await build(meta, blob).catch(console.warn);
  }
}

export { prettySize };
