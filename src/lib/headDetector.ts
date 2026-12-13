import * as ort from "onnxruntime-web/wasm";
import { configureOrtRuntime } from "./yunet";

export interface HeadDetection {
  /** Normalized box in the source frame. */
  x: number;
  y: number;
  width: number;
  height: number;
  score: number;
}

export interface HeadDetectionResult {
  heads: HeadDetection[];
  inferenceMs: number;
  preprocessMs: number;
}

const INPUT_SIZE = 640;
const SCORE_THRESHOLD = 0.2;
const NMS_THRESHOLD = 0.45;

export async function createHeadDetectorSession(
  modelBuffer: ArrayBuffer
): Promise<ort.InferenceSession> {
  configureOrtRuntime();
  return ort.InferenceSession.create(new Uint8Array(modelBuffer), {
    executionProviders: ["wasm"],
    graphOptimizationLevel: "all"
  });
}

function iou(a: HeadDetection, b: HeadDetection): number {
  const left = Math.max(a.x, b.x);
  const top = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const bottom = Math.min(a.y + a.height, b.y + b.height);
  if (right <= left || bottom <= top) return 0;
  const intersection = (right - left) * (bottom - top);
  const union = a.width * a.height + b.width * b.height - intersection;
  return union > 0 ? intersection / union : 0;
}

function nms(candidates: HeadDetection[]): HeadDetection[] {
  const sorted = [...candidates].sort((a, b) => b.score - a.score);
  const keep: HeadDetection[] = [];
  for (const candidate of sorted) {
    if (keep.every((accepted) => iou(candidate, accepted) < NMS_THRESHOLD)) {
      keep.push(candidate);
    }
  }
  return keep;
}

/**
 * YOLOv8n head detector trained on SCUT-HEAD / classroom heads. Input is a
 * 640x640 RGB letterboxed frame, output is [1, 5, 8400].
 */
export async function runHeadDetection(
  session: ort.InferenceSession,
  source: HTMLCanvasElement | OffscreenCanvas,
  sourceWidth: number,
  sourceHeight: number,
  targetCtx: CanvasRenderingContext2D
): Promise<HeadDetectionResult> {
  const preprocessStart = performance.now();
  const ratio = Math.min(INPUT_SIZE / sourceWidth, INPUT_SIZE / sourceHeight);
  const drawWidth = Math.round(sourceWidth * ratio);
  const drawHeight = Math.round(sourceHeight * ratio);
  const offsetX = Math.round((INPUT_SIZE - drawWidth) / 2);
  const offsetY = Math.round((INPUT_SIZE - drawHeight) / 2);

  targetCtx.fillStyle = "rgb(114,114,114)";
  targetCtx.fillRect(0, 0, INPUT_SIZE, INPUT_SIZE);
  targetCtx.imageSmoothingEnabled = true;
  targetCtx.drawImage(source, 0, 0, sourceWidth, sourceHeight, offsetX, offsetY, drawWidth, drawHeight);

  const pixels = targetCtx.getImageData(0, 0, INPUT_SIZE, INPUT_SIZE).data;
  const plane = INPUT_SIZE * INPUT_SIZE;
  const data = new Float32Array(plane * 3);
  for (let pixel = 0, sourceIndex = 0; pixel < plane; pixel += 1, sourceIndex += 4) {
    data[pixel] = pixels[sourceIndex] / 255;
    data[plane + pixel] = pixels[sourceIndex + 1] / 255;
    data[plane * 2 + pixel] = pixels[sourceIndex + 2] / 255;
  }
  const tensor = new ort.Tensor("float32", data, [1, 3, INPUT_SIZE, INPUT_SIZE]);
  const preprocessMs = performance.now() - preprocessStart;

  const inferenceStart = performance.now();
  const outputs = await session.run({ images: tensor });
  const inferenceMs = performance.now() - inferenceStart;
  const output = outputs.output0 ?? outputs.output;
  if (!output) throw new Error("人头检测模型没有返回结果");

  // [1, 5, 8400] -> read transposed: anchor * 5 + field.
  const values = output.data as Float32Array;
  const anchors = output.dims[2] ?? 8400;
  const candidates: HeadDetection[] = [];
  for (let anchor = 0; anchor < anchors; anchor += 1) {
    const score = values[anchor + (4 + 0) * anchors];
    if (!Number.isFinite(score) || score < SCORE_THRESHOLD) continue;
    const cx = values[anchor];
    const cy = values[anchor + anchors];
    const width = values[anchor + anchors * 2];
    const height = values[anchor + anchors * 3];
    if (
      !Number.isFinite(cx) ||
      !Number.isFinite(cy) ||
      !Number.isFinite(width) ||
      !Number.isFinite(height) ||
      width <= 0 ||
      height <= 0
    ) {
      continue;
    }
    const x = (cx - width / 2 - offsetX) / ratio;
    const y = (cy - height / 2 - offsetY) / ratio;
    const w = width / ratio;
    const h = height / ratio;
    if (x + w <= 0 || y + h <= 0 || x >= sourceWidth || y >= sourceHeight) continue;
    candidates.push({
      x: x / sourceWidth,
      y: y / sourceHeight,
      width: w / sourceWidth,
      height: h / sourceHeight,
      score
    });
  }

  return {
    heads: nms(candidates),
    inferenceMs,
    preprocessMs
  };
}

export function closeHeadDetector(session: ort.InferenceSession | null): void {
  if (session) void session.release();
}
