import * as ort from "onnxruntime-web/wasm";

export interface YuNetKeypoint {
  x: number;
  y: number;
}

export interface YuNetDetection {
  /** Normalized box in the source frame. */
  x: number;
  y: number;
  width: number;
  height: number;
  score: number;
  keypoints: YuNetKeypoint[];
}

export interface YuNetRunResult {
  detections: YuNetDetection[];
  inferenceMs: number;
  preprocessMs: number;
  inputWidth: number;
  inputHeight: number;
}

const STRIDES = [8, 16, 32] as const;
const SCORE_THRESHOLD = 0.3;
const NMS_THRESHOLD = 0.3;
const TOP_K = 5000;

let runtimeConfigured = false;

export function configureOrtRuntime(): void {
  if (runtimeConfigured) return;
  ort.env.wasm.wasmPaths = `${import.meta.env.BASE_URL}models/ort/`;
  // Multithreading needs cross-origin isolation, which static hosts usually
  // do not provide. Single-threaded SIMD is reliable on iOS Safari.
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.proxy = false;
  ort.env.logLevel = "fatal";
  runtimeConfigured = true;
}

export async function createYuNetSession(
  modelBuffer: ArrayBuffer
): Promise<ort.InferenceSession> {
  configureOrtRuntime();
  return ort.InferenceSession.create(new Uint8Array(modelBuffer), {
    executionProviders: ["wasm"],
    graphOptimizationLevel: "all"
  });
}

interface Candidate extends YuNetDetection {
  order: number;
}

function iou(a: YuNetDetection, b: YuNetDetection): number {
  const left = Math.max(a.x, b.x);
  const top = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const bottom = Math.min(a.y + a.height, b.y + b.height);
  if (right <= left || bottom <= top) return 0;
  const intersection = (right - left) * (bottom - top);
  const union =
    a.width * a.height + b.width * b.height - intersection;
  return union > 0 ? intersection / union : 0;
}

function nms(candidates: Candidate[], threshold: number): YuNetDetection[] {
  const sorted = [...candidates].sort((a, b) => b.score - a.score);
  const keep: Candidate[] = [];
  for (const candidate of sorted) {
    let suppressed = false;
    for (const accepted of keep) {
      if (iou(candidate, accepted) >= threshold) {
        suppressed = true;
        break;
      }
    }
    if (!suppressed) {
      keep.push(candidate);
      if (keep.length >= TOP_K) break;
    }
  }
  return keep.map(({ order: _order, ...detection }) => detection);
}

function padTo32(value: number): number {
  return Math.ceil(value / 32) * 32;
}

/**
 * Build the NCHW BGR tensor expected by YuNet. The image is padded on the
 * bottom/right to a multiple of 32, matching OpenCV's FaceDetectorYN.
 */
export function imageDataToTensor(
  pixels: Uint8ClampedArray,
  width: number,
  height: number
): { data: Float32Array; inputWidth: number; inputHeight: number } {
  const inputWidth = padTo32(width);
  const inputHeight = padTo32(height);
  const plane = inputWidth * inputHeight;
  const data = new Float32Array(plane * 3);
  for (let pixel = 0, source = 0; source < pixels.length; pixel += 1, source += 4) {
    const x = pixel % width;
    const y = (pixel / width) | 0;
    const target = y * inputWidth + x;
    // OpenCV's blobFromImage receives BGR by default; YuNet was trained that way.
    data[target] = pixels[source + 2];
    data[plane + target] = pixels[source + 1];
    data[plane * 2 + target] = pixels[source];
  }
  return { data, inputWidth, inputHeight };
}

export async function runYuNet(
  session: ort.InferenceSession,
  pixels: Uint8ClampedArray,
  width: number,
  height: number
): Promise<YuNetRunResult> {
  const preprocessStart = performance.now();
  const { data, inputWidth, inputHeight } = imageDataToTensor(
    pixels,
    width,
    height
  );
  const tensor = new ort.Tensor("float32", data, [1, 3, inputHeight, inputWidth]);
  const preprocessMs = performance.now() - preprocessStart;

  const inferenceStart = performance.now();
  const outputs = await session.run({ input: tensor });
  const inferenceMs = performance.now() - inferenceStart;

  const candidates: Candidate[] = [];
  let order = 0;
  for (let index = 0; index < STRIDES.length; index += 1) {
    const stride = STRIDES[index];
    const cls = outputs[`cls_${stride}`];
    const obj = outputs[`obj_${stride}`];
    const bbox = outputs[`bbox_${stride}`];
    const kps = outputs[`kps_${stride}`];
    if (!cls || !obj || !bbox || !kps) continue;

    const rows = inputHeight / stride;
    const cols = inputWidth / stride;
    const clsData = cls.data as Float32Array;
    const objData = obj.data as Float32Array;
    const bboxData = bbox.data as Float32Array;
    const kpsData = kps.data as Float32Array;

    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        const anchor = r * cols + c;
        const clsScore = Math.min(1, Math.max(0, clsData[anchor]));
        const objScore = Math.min(1, Math.max(0, objData[anchor]));
        const score = Math.sqrt(clsScore * objScore);
        if (!Number.isFinite(score) || score < SCORE_THRESHOLD) continue;

        const cx = (c + bboxData[anchor * 4]) * stride;
        const cy = (r + bboxData[anchor * 4 + 1]) * stride;
        const boxWidth = Math.exp(bboxData[anchor * 4 + 2]) * stride;
        const boxHeight = Math.exp(bboxData[anchor * 4 + 3]) * stride;
        if (
          !Number.isFinite(cx) ||
          !Number.isFinite(cy) ||
          !Number.isFinite(boxWidth) ||
          !Number.isFinite(boxHeight) ||
          boxWidth <= 0 ||
          boxHeight <= 0
        ) {
          continue;
        }
        const x = cx - boxWidth / 2;
        const y = cy - boxHeight / 2;
        if (x + boxWidth <= 0 || y + boxHeight <= 0) continue;
        if (x >= width || y >= height) continue;

        const keypoints: YuNetKeypoint[] = [];
        for (let point = 0; point < 5; point += 1) {
          keypoints.push({
            x: (kpsData[anchor * 10 + point * 2] + c) * stride,
            y: (kpsData[anchor * 10 + point * 2 + 1] + r) * stride
          });
        }

        candidates.push({
          x: x / width,
          y: y / height,
          width: boxWidth / width,
          height: boxHeight / height,
          score,
          keypoints: keypoints.map((point) => ({
            x: point.x / width,
            y: point.y / height
          })),
          order
        });
        order += 1;
      }
    }
  }

  return {
    detections: nms(candidates, NMS_THRESHOLD),
    inferenceMs,
    preprocessMs,
    inputWidth,
    inputHeight
  };
}

export function closeYuNet(session: ort.InferenceSession): void {
  void session.release();
}
