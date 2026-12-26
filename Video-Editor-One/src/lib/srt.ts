import type { Clip } from "../types";

const parseTime = (s: string) => {
  const m = s.trim().match(/(?:(\d+):)?(\d+):(\d+)[,.](\d+)/);
  if (!m) return NaN;
  return Number(m[1] || 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4].padEnd(3, "0").slice(0, 3)) / 1000;
};

export function parseSrt(src: string) {
  return src.replace(/\r/g, "").split(/\n\n+/).flatMap((block) => {
    const lines = block.split("\n");
    const i = lines.findIndex((l) => l.includes("-->"));
    if (i < 0) return [];
    const [a, b] = lines[i].split("-->");
    const start = parseTime(a), end = parseTime(b);
    const text = lines.slice(i + 1).join("\n").replace(/<[^>]+>/g, "").trim();
    return text && end > start ? [{ start, end, text }] : [];
  });
}

const fmt = (t: number) => {
  const ms = Math.round(t * 1000);
  const p = (n: number, l = 2) => String(n).padStart(l, "0");
  return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`;
};

export function toSrt(clips: Clip[]) {
  return clips
    .filter((c) => c.type === "text")
    .sort((a, b) => a.start - b.start)
    .map((c, i) => `${i + 1}\n${fmt(c.start)} --> ${fmt(c.start + c.duration)}\n${c.text}\n`)
    .join("\n");
}
