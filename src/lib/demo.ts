import { makeClip, newProject } from "../store";
import type { Project } from "../types";

/** Proyek contoh yang menampilkan fitur baru tanpa perlu media. */
export function demoProject(): Project {
  const p = newProject("Demo Transisi");
  const [text, overlay, video] = p.tracks;
  p.clips = [
    makeClip("color", video.id, 0, { name: "Intro", duration: 4, color: "#7c3aed", color2: "#db2777", fadeIn: 0.6 }),
    makeClip("color", video.id, 4, { name: "Glitch", duration: 4, color: "#0f172a", color2: "#0ea5e9", transitionIn: "glitch" }),
    makeClip("color", video.id, 8, { name: "Iris", duration: 4, color: "#111827", color2: "#374151", transitionIn: "iris", fadeOut: 1 }),
    makeClip("text", text.id, 0.3, { name: "Judul", text: "POTONG 2.0", duration: 3.7, font: "Impact", fontSize: 110, transitionIn: "zoom", transitionOut: "fade" }),
    makeClip("text", text.id, 4.5, { name: "Fitur", text: "Perkakas pintar, bilah perintah,\nproyek ganda, penanda ketukan", duration: 3.5, fontSize: 44, motion: "typewriter" }),
    makeClip("text", text.id, 8.5, { name: "Outro", text: "Terima kasih!", duration: 3.5, fontSize: 96, color: "#fde047", transitionIn: "flash" }),
    makeClip("text", overlay.id, 8.8, { name: "Stiker", text: "🎉", duration: 3, fontSize: 130, y: -190, motion: "float", transitionIn: "spin" }),
  ];
  p.markers = [4, 8];
  return p;
}
