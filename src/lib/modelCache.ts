const DB_NAME = "headup-cache";
const DB_VERSION = 1;
const STORE = "models";

interface ModelSpec {
  key: string;
  file: string;
  expectedBytes: number;
  label: string;
}

const DETECTOR_MODEL: ModelSpec = {
  key: "face_detection_full_range_sparse_v2",
  file: "face_detection_full_range_sparse.tflite",
  expectedBytes: 676_746,
  label: "全姿态人脸检测"
};

const LANDMARKER_MODEL: ModelSpec = {
  key: "face_landmarker_v2_pose",
  file: "face_landmarker_v2.task",
  expectedBytes: 1_402_487,
  label: "三维姿态矩阵"
};

const MODEL_SPECS = [DETECTOR_MODEL, LANDMARKER_MODEL];

export interface ModelProgress {
  loaded: number;
  total: number;
  ratio: number;
  fromCache: boolean;
  label: string;
}

export interface VisionModels {
  detector: ArrayBuffer;
  landmarker: ArrayBuffer;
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
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("缓存数据库打开失败"));
  });
}

async function readCachedModel(key: string): Promise<ArrayBuffer | null> {
  let db: IDBDatabase | null = null;
  try {
    db = await openDb();
    const value = await new Promise<unknown>((resolve, reject) => {
      const tx = db!.transaction(STORE, "readonly");
      const request = tx.objectStore(STORE).get(key);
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

async function writeCachedModel(key: string, buffer: ArrayBuffer): Promise<void> {
  let db: IDBDatabase | null = null;
  try {
    db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db!.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put(new Blob([buffer]), key);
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
  spec: ModelSpec,
  onChunk: (bytes: number) => void
): Promise<ArrayBuffer> {
  const url = `${import.meta.env.BASE_URL}models/${spec.file}`;
  const response = await fetch(url, { cache: "force-cache" });
  if (!response.ok) {
    throw new Error(`模型下载失败（HTTP ${response.status}）`);
  }
  if (!response.body) {
    const buffer = await response.arrayBuffer();
    onChunk(buffer.byteLength);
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
      onChunk(value.byteLength);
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

async function prepareOne(
  spec: ModelSpec,
  onProgress: (progress: ModelProgress) => void,
  completedBefore: number,
  totalEstimate: number
): Promise<{ buffer: ArrayBuffer; fromCache: boolean; bytes: number }> {
  const cached = await readCachedModel(spec.key);
  if (cached && cached.byteLength > spec.expectedBytes * 0.5) {
    onProgress({
      loaded: completedBefore + cached.byteLength,
      total: totalEstimate,
      ratio: Math.min(1, (completedBefore + cached.byteLength) / totalEstimate),
      fromCache: true,
      label: spec.label
    });
    return { buffer: cached, fromCache: true, bytes: cached.byteLength };
  }

  let streamed = 0;
  const buffer = await fetchModel(spec, (bytes) => {
    streamed += bytes;
    onProgress({
      loaded: completedBefore + streamed,
      total: totalEstimate,
      ratio: Math.min(1, (completedBefore + streamed) / totalEstimate),
      fromCache: false,
      label: spec.label
    });
  });
  if (buffer.byteLength < spec.expectedBytes * 0.5) {
    throw new Error("模型文件不完整，请检查网络后重试");
  }
  await writeCachedModel(spec.key, buffer);
  return { buffer, fromCache: false, bytes: buffer.byteLength };
}

export async function prepareVisionModels(
  onProgress?: (progress: ModelProgress) => void
): Promise<VisionModels> {
  const totalEstimate = MODEL_SPECS.reduce(
    (sum, spec) => sum + spec.expectedBytes,
    0
  );
  let completed = 0;
  let allCached = true;
  const buffers: ArrayBuffer[] = [];

  for (const spec of MODEL_SPECS) {
    const result = await prepareOne(
      spec,
      (progress) => onProgress?.(progress),
      completed,
      totalEstimate
    );
    buffers.push(result.buffer);
    completed += result.bytes;
    allCached = allCached && result.fromCache;
  }

  onProgress?.({
    loaded: completed,
    total: completed,
    ratio: 1,
    fromCache: allCached,
    label: "视觉模型已就绪"
  });
  return {
    detector: buffers[0],
    landmarker: buffers[1],
    bytes: completed,
    fromCache: allCached
  };
}

export async function clearModelCache(): Promise<void> {
  const db = await openDb().catch(() => null);
  if (!db) return;
  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE, "readwrite");
    for (const spec of MODEL_SPECS) tx.objectStore(STORE).delete(spec.key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
  db.close();

  // Remove the service-worker runtime copies as well so "clear" really means
  // the next launch downloads fresh files.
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
  let total = 0;
  for (const spec of MODEL_SPECS) {
    const cached = await readCachedModel(spec.key);
    if (cached) total += cached.byteLength;
  }
  return total > 0 ? { bytes: total } : null;
}
