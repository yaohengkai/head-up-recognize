const DB_NAME = "headup-cache";
const DB_VERSION = 2;
const STORE = "models";
const MODEL_KEY = "yunet_2023mar_dynamic_v2";
const MODEL_FILE = "yunet-2023mar.onnx";
const MODEL_BYTES = 229_486;

export interface ModelProgress {
  loaded: number;
  total: number;
  ratio: number;
  fromCache: boolean;
  label: string;
}

export interface VisionModel {
  model: ArrayBuffer;
  bytes: number;
  fromCache: boolean;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!("indexedDB" in globalThis)) {
      reject(new Error("此浏览器不支持 IndexedDB"));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      const store = db.objectStoreNames.contains(STORE)
        ? request.transaction!.objectStore(STORE)
        : db.createObjectStore(STORE);
      // Model formats changed between app versions; drop old cached weights.
      store.clear();
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("缓存数据库打开失败"));
  });
}

async function readCachedModel(): Promise<ArrayBuffer | null> {
  let db: IDBDatabase | null = null;
  try {
    db = await openDb();
    const value = await new Promise<unknown>((resolve, reject) => {
      const tx = db!.transaction(STORE, "readonly");
      const request = tx.objectStore(STORE).get(MODEL_KEY);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    if (value instanceof Blob) return await value.arrayBuffer();
    if (value instanceof ArrayBuffer) return value;
    if (value instanceof Uint8Array) {
      return value.buffer.slice(
        value.byteOffset,
        value.byteOffset + value.byteLength
      ) as ArrayBuffer;
    }
    return null;
  } catch {
    return null;
  } finally {
    db?.close();
  }
}

async function writeCachedModel(buffer: ArrayBuffer): Promise<void> {
  let db: IDBDatabase | null = null;
  try {
    db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db!.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put(new Blob([buffer]), MODEL_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    if (navigator.storage?.persist) {
      await navigator.storage.persist().catch(() => false);
    }
  } catch {
    // A cache write failure must never prevent inference.
  } finally {
    db?.close();
  }
}

async function fetchModel(
  onProgress: (progress: ModelProgress) => void
): Promise<ArrayBuffer> {
  const url = `${import.meta.env.BASE_URL}models/${MODEL_FILE}`;
  const response = await fetch(url, { cache: "force-cache" });
  if (!response.ok) {
    throw new Error(`模型下载失败（HTTP ${response.status}）`);
  }
  const total = Number(response.headers.get("content-length")) || MODEL_BYTES;
  if (!response.body) {
    const buffer = await response.arrayBuffer();
    onProgress({
      loaded: buffer.byteLength,
      total: buffer.byteLength,
      ratio: 1,
      fromCache: false,
      label: "YuNet 人脸模型"
    });
    return buffer;
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      loaded += value.byteLength;
      onProgress({
        loaded,
        total,
        ratio: total > 0 ? Math.min(1, loaded / total) : 0,
        fromCache: false,
        label: "YuNet 人脸模型"
      });
    }
  }
  const merged = new Uint8Array(loaded);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged.buffer;
}

export async function prepareVisionModels(
  onProgress?: (progress: ModelProgress) => void
): Promise<VisionModel> {
  const cached = await readCachedModel();
  if (cached && cached.byteLength > MODEL_BYTES * 0.5) {
    onProgress?.({
      loaded: cached.byteLength,
      total: cached.byteLength,
      ratio: 1,
      fromCache: true,
      label: "YuNet 人脸模型"
    });
    return { model: cached, bytes: cached.byteLength, fromCache: true };
  }

  const buffer = await fetchModel((progress) => onProgress?.(progress));
  if (buffer.byteLength < MODEL_BYTES * 0.5) {
    throw new Error("模型文件不完整，请检查网络后重试");
  }
  await writeCachedModel(buffer);
  onProgress?.({
    loaded: buffer.byteLength,
    total: buffer.byteLength,
    ratio: 1,
    fromCache: false,
    label: "YuNet 人脸模型"
  });
  return { model: buffer, bytes: buffer.byteLength, fromCache: false };
}

export async function clearModelCache(): Promise<void> {
  const db = await openDb().catch(() => null);
  if (db) {
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
    db.close();
  }

  if ("caches" in globalThis) {
    const names = await caches.keys();
    await Promise.all(
      names.map(async (name) => {
        const cache = await caches.open(name);
        const requests = await cache.keys();
        await Promise.all(
          requests
            .filter((request) => request.url.includes("/models/"))
            .map((request) => cache.delete(request))
        );
      })
    );
  }
}

export async function modelCacheInfo(): Promise<{ bytes: number } | null> {
  const cached = await readCachedModel();
  return cached ? { bytes: cached.byteLength } : null;
}
