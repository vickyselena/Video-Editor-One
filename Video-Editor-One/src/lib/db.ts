import type { AssetMeta, Project } from "../types";

const DB = "potong-video-editor";
const VERSION = 2;

function open(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, VERSION);
    r.onupgradeneeded = () => {
      const db = r.result;
      if (!db.objectStoreNames.contains("assets")) db.createObjectStore("assets", { keyPath: "id" });
      if (!db.objectStoreNames.contains("project")) db.createObjectStore("project");
      if (!db.objectStoreNames.contains("projects")) db.createObjectStore("projects", { keyPath: "id" });
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}

async function run<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise((res, rej) => {
    const tx = db.transaction(store, mode);
    const req = fn(tx.objectStore(store));
    tx.oncomplete = () => { db.close(); res(req.result); };
    tx.onerror = tx.onabort = () => { db.close(); rej(tx.error); };
  });
}

export type StoredAsset = AssetMeta & { blob: Blob };
/** Proyek tersimpan: data proyek + poster untuk galeri. */
export type StoredProject = Project & { poster?: string };

const sortRecent = (l: StoredProject[]) => l.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));

export const db = {
  saveAsset: (a: StoredAsset) => run("assets", "readwrite", (s) => s.put(a)),
  deleteAsset: (id: string) => run("assets", "readwrite", (s) => s.delete(id)),
  clearAssets: () => run("assets", "readwrite", (s) => s.clear()),
  allAssets: () => run<StoredAsset[]>("assets", "readonly", (s) => s.getAll()),

  saveProject: (p: Project, poster?: string) =>
    run("projects", "readwrite", (s) => s.put({ ...p, poster })),
  deleteProject: (id: string) => run("projects", "readwrite", (s) => s.delete(id)),
  getProject: (id: string) => run<StoredProject | undefined>("projects", "readonly", (s) => s.get(id)),
  allProjects: async () => sortRecent(await run<StoredProject[]>("projects", "readonly", (s) => s.getAll())),
  /** Simpanan versi lama (satu proyek) — dipakai sekali untuk migrasi. */
  loadLegacy: () => run<Project | undefined>("project", "readonly", (s) => s.get("current")),
  clearLegacy: () => run("project", "readwrite", (s) => s.delete("current")),

  /** Perkiraan ruang yang dipakai media di perangkat. */
  usage: async () => {
    try {
      const e = await navigator.storage?.estimate?.();
      if (e?.usage) return e.usage;
    } catch { /* Safari lama */ }
    const all = await db.allAssets();
    return all.reduce((n, a) => n + (a.blob?.size || 0), 0);
  },
};
