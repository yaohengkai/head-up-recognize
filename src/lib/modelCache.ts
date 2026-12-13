const DB_NAME = "headup-cache";
const DB_VERSION = 3;
const STORE = "models";

interface ModelSpec {
  key: string;
  file: string;
  expectedBytes: number;
  label: string;
}

const DETECTOR: ModelSpec = {
  key: "yunet_2023mar_dynamic_v3",
  file: "yunet-2023mar.onnx",
  expectedBytes: 229_486,
  label: "YuNet 人脸检测"
};

const POSE: ModelSpec = {
  key: "fsanet_1x1_v1",
  file: "fsanet-1x1.onnx",
  expectedBytes: 1_247_488,
  label: "FSA-Net 头部姿态"
};

const HEADS: ModelSpec = {
  key: "head_scut_yolov8n_v1",
  file: "head-scut-yolov8n.onnx",
  expectedBytes: 12_265_735,
  label: "教室人头检测"
};

const MODELS = [DETECTOR, POSE, HEADS];

export interface ModelProgress {
  loaded: number;
  total: number;
  ratio: number;
  fromCache: boolean;
  label: string;
}

export interface VisionModels {
  detector: ArrayBuffer;
  pose: ArrayBuffer;
  head: ArrayBuffer;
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
      store.clear();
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
  onProgress: (loaded: number) => void
): Promise<ArrayBuffer> {
  const url = `${import.meta.env.BASE_URL}models/${spec.file}`;
  const response = await fetch(url, { cache: "force-cache" });
  if (!response.ok) {
    throw new Error(`${spec.label} 下载失败（HTTP ${response.status}）`);
  }
  if (!response.body) {
    const buffer = await response.arrayBuffer();
    onProgress(buffer.byteLength);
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
      onProgress(loaded);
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
  completed: number,
  total: number
): Promise<{ buffer: ArrayBuffer; fromCache: boolean; bytes: number }> {
  const cached = await readCachedModel(spec.key);
  if (cached && cached.byteLength > spec.expectedBytes * 0.5) {
    onProgress({
      loaded: completed + cached.byteLength,
      total,
      ratio: Math.min(1, (completed + cached.byteLength) / total),
      fromCache: true,
      label: spec.label
    });
    return { buffer: cached, fromCache: true, bytes: cached.byteLength };
  }

  const buffer = await fetchModel(spec, (loaded) => {
    onProgress({
      loaded: completed + loaded,
      total,
      ratio: Math.min(1, (completed + loaded) / total),
      fromCache: false,
      label: spec.label
    });
  });
  if (buffer.byteLength < spec.expectedBytes * 0.5) {
    throw new Error(`${spec.label} 文件不完整，请检查网络后重试`);
  }
  await writeCachedModel(spec.key, buffer);
  return { buffer, fromCache: false, bytes: buffer.byteLength };
}

export async function prepareVisionModels(
  onProgress?: (progress: ModelProgress) => void
): Promise<VisionModels> {
  const total = MODELS.reduce((sum, model) => sum + model.expectedBytes, 0);
  let completed = 0;
  let allCached = true;
  const buffers: ArrayBuffer[] = [];

  for (const spec of MODELS) {
    const result = await prepareOne(
      spec,
      (progress) => onProgress?.(progress),
      completed,
      total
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
    label: "检测 + 姿态 + 人头模型已就绪"
  });
  return {
    detector: buffers[0],
    pose: buffers[1],
    head: buffers[2],
    bytes: completed,
    fromCache: allCached
  };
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
