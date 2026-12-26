/**
 * Impor media dari tautan: pembersihan URL, pengenalan jenis berkas,
 * konversi tautan berbagi (Dropbox / Google Drive / GitHub) ke unduhan langsung,
 * dan pengunduhan bertahap lewat ReadableStream.
 */

export type LinkKind = "video" | "audio" | "image" | "json" | "unknown";

const EXT_KIND: [LinkKind, RegExp][] = [
  ["json", /\.(potong\.json|json)$/i],
  ["video", /\.(mp4|m4v|mov|webm|mkv|ogv|avi|mpg|mpeg|3gp|ts)$/i],
  ["audio", /\.(mp3|wav|ogg|oga|m4a|aac|flac|opus|weba|amr)$/i],
  ["image", /\.(png|jpe?g|gif|webp|avif|bmp|svg|tiff?)$/i],
];

/** Maksimal 600 MB — di atas itu browser biasanya kehabisan memori. */
export const MAX_BYTES = 600 * 1024 * 1024;

/** Lengkapi tautan yang ditulis tanpa skema dan buang tanda baca pembungkus. */
export function toUrl(input: string): string {
  const raw = input.trim().replace(/^["'<\s]+|["'>\s.,;:!?]+$/g, "");
  if (!raw) return "";
  if (/^https?:\/\//i.test(raw)) return raw;
  if (/^(www|dropbox|drive|github|gist)\./i.test(raw) || /^[\w.-]+\.[a-z]{2,}\//i.test(raw)) return `https://${raw}`;
  return raw;
}

/** Ambil semua tautan dari sebuah teks (boleh beberapa baris / bercampur teks lain). */
export function extractLinks(text: string): string[] {
  const found: string[] = [];
  for (const line of text.split(/\s+/)) {
    const url = toUrl(line);
    if (/^https?:\/\/[^\s]+$/i.test(url) && !found.includes(url)) found.push(url);
  }
  return found;
}

export interface Normalized {
  url: string;
  /** Diisi bila tautan berbagi diubah menjadi tautan berkas langsung. */
  note?: string;
  host: string;
}

/**
 * Ubah halaman berbagi jadi berkas langsung bila polanya dikenal.
 * Server yang mengirim header CORS akan berhasil diunduh penuh;
 * sisanya tetap bisa dicoba sebagai pemutaran langsung.
 */
export function normalizeLink(input: string): Normalized {
  const url = toUrl(input);
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return { url, host: "" };
  }
  const host = u.hostname.toLowerCase().replace(/^www\./, "");
  const base: Normalized = { url: u.toString(), host };

  // Google Drive: /file/d/ID/view, /open?id=ID, /uc?id=ID
  if (/(^|\.)drive\.google\.com$/.test(host) || /^drive\.usercontent\.google\.com$/.test(host)) {
    const id =
      u.pathname.match(/\/file\/d\/([\w-]{10,})/)?.[1] ??
      u.pathname.match(/^\/d\/([\w-]{10,})/)?.[1] ??
      u.searchParams.get("id") ??
      "";
    if (id) {
      return { url: `https://drive.usercontent.google.com/download?id=${id}&export=download&confirm=t`, note: "Tautan Google Drive diubah ke unduhan langsung", host };
    }
  }

  // Dropbox: /s/…, /sh/…, /scl/fi/… dengan ?dl=0
  if (/(^|\.)dropbox\.com$/.test(host) && /\/s(h|cl)?\//.test(u.pathname)) {
    u.searchParams.set("dl", "1");
    return { url: u.toString(), note: "Dropbox diatur ke unduhan langsung (dl=1)", host };
  }

  // GitHub / Gist: blob → raw agar CORS tersedia
  if (host === "github.com") {
    const m = u.pathname.match(/^\/([^/]+)\/([^/]+)\/blob\/(.+)$/);
    if (m) return { url: `https://raw.githubusercontent.com/${m[1]}/${m[2]}/${m[3]}`, note: "Tautan GitHub blob diubah ke raw.githubusercontent.com", host };
  }
  if (host === "gist.github.com") {
    return { url: `https://gist.githubusercontent.com${u.pathname}${u.search}`, note: "Gist diubah ke tautan mentah", host };
  }

  // GitLab: /-/raw/ sudah langsung, biarkan apa adanya
  return base;
}

/** Tebak jenis berkas dari ekstensi path, query, atau fragment. */
export function classify(url: string, mime = ""): LinkKind {
  const m = mime.split(";")[0].trim().toLowerCase();
  if (m.startsWith("video/")) return "video";
  if (m.startsWith("audio/")) return "audio";
  if (m.startsWith("image/")) return "image";
  if (m === "application/json" || m === "text/json") return "json";
  let path = url;
  try {
    const u = new URL(url);
    path = decodeURIComponent(`${u.pathname}${u.search}${u.hash}`);
  } catch {
    /* biarkan */
  }
  const clean = path.split("?")[0].split("#")[0];
  for (const [kind, re] of EXT_KIND) if (re.test(clean)) return kind;
  // Beberapa tautan menyimpan nama berkas di query.
  for (const q of ["filename", "name", "file", "dn"]) {
    const v = path.match(new RegExp(`[?&]${q}=([^&]+)`, "i"))?.[1];
    if (v) for (const [kind, re] of EXT_KIND) if (re.test(decodeURIComponent(v))) return kind;
  }
  return "unknown";
}

export const KIND_LABEL: Record<LinkKind, string> = {
  video: "Video",
  audio: "Audio",
  image: "Gambar",
  json: "Proyek",
  unknown: "Tak dikenal",
};

/** Nama berkas tampilan dari URL: pakai nama file bila ada, jika tidak pakai host. */
export function linkName(url: string): string {
  try {
    const u = new URL(url);
    const last = decodeURIComponent(u.pathname.split("/").filter(Boolean).pop() ?? "");
    if (last && /\.[a-z0-9]{2,5}$/i.test(last)) return last;
    const q = u.searchParams.get("filename") || u.searchParams.get("name");
    if (q) return decodeURIComponent(q);
    // Tautan unduhan berbasis ID (Google Drive & sebangsanya) tetap perlu label yang bisa dibaca.
    const id = u.searchParams.get("id");
    const host = u.hostname.replace(/^www\./, "");
    if (id) return `${/drive/.test(host) ? "Drive" : "Berkas"}-${id.slice(0, 10)}`;
    return host;
  } catch {
    return url.slice(0, 40);
  }
}

export function prettySize(bytes: number): string {
  if (!bytes || !Number.isFinite(bytes)) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1073741824) return `${(bytes / 1048576).toFixed(1)} MB`;
  return `${(bytes / 1073741824).toFixed(2)} GB`;
}

function nameFromDisposition(header: string | null): string {
  if (!header) return "";
  const star = header.match(/filename\*=(?:UTF-8'')?([^;]+)/i)?.[1];
  if (star) return decodeURIComponent(star.replace(/^["']|["';]+$/g, ""));
  const plain = header.match(/filename="?([^";]+)"?/i)?.[1];
  return plain ? decodeURIComponent(plain.trim()) : "";
}

export interface Fetched {
  blob: Blob;
  name: string;
  mime: string;
}

/**
 * Unduh berkas dari tautan dengan laporan progres.
 * Gagal karena CORS/jejaring → pemanggil dapat memutuskan putar langsung.
 */
export async function fetchWithProgress(
  url: string,
  onProgress: (received: number, total: number) => void,
  signal?: AbortSignal,
): Promise<Fetched> {
  const res = await fetch(url, { mode: "cors", credentials: "omit", redirect: "follow", signal });
  if (!res.ok) throw new Error(`Server membalas ${res.status}${res.statusText ? ` ${res.statusText}` : ""}`);

  const mime = (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  const total = Number(res.headers.get("content-length") ?? 0);
  let name = nameFromDisposition(res.headers.get("content-disposition"));

  const chunks: BlobPart[] = [];
  let received = 0;
  if (res.body) {
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value as unknown as BlobPart);
        received += value.byteLength;
        if (received > MAX_BYTES) {
          reader.cancel().catch(() => {});
          throw new Error(`Berkas melebihi ${prettySize(MAX_BYTES)} — unduh manual lalu impor sebagai file`);
        }
        // content-length bisa berisi ukuran terkompresi, jadi jangan pernah lebih kecil dari progres.
        onProgress(received, Math.max(total, received));
      }
    }
  } else {
    const buf = await res.arrayBuffer();
    chunks.push(buf);
    received = buf.byteLength;
    onProgress(received, Math.max(total, received));
  }

  if (!name) {
    try {
      name = linkName(new URL(url, res.url).toString()) || linkName(res.url);
    } catch {
      name = "";
    }
  }
  if (!received) throw new Error("Berkas kosong (0 byte)");
  // Halaman login / indeks direktori bukan media — hentikan awal agar pesannya jelas.
  if (mime === "text/html" || mime === "application/xhtml+xml") {
    throw new Error("Tautan mengembalikan halaman HTML, bukan berkas media. Biasanya server minta login atau tautannya belum langsung.");
  }
  const kindless = mime.startsWith("video/") || mime.startsWith("audio/") || mime.startsWith("image/");
  return { blob: new Blob(chunks, { type: kindless ? mime : "" }), name, mime };
}

/** Pesan gagal yang bisa ditindaklanjuti pengguna. */
export function explainError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  if (/Failed to fetch|NetworkError|Load failed|TypeError/i.test(msg)) {
    return "Ditolak browser (tidak ada header CORS) atau server tidak bisa dijangkau";
  }
  if (/abort/i.test(msg)) return "Dibatalkan";
  return msg;
}
