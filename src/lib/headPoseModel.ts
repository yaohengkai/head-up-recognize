import * as ort from "onnxruntime-web/wasm";
import { configureOrtRuntime } from "./yunet";

export interface HeadPoseAngles {
  /** Positive = head up (we flip FSA-Net's convention for the UI). */
  pitch: number;
  yaw: number;
  roll: number;
}

export async function createHeadPoseSession(
  modelBuffer: ArrayBuffer
): Promise<ort.InferenceSession> {
  configureOrtRuntime();
  return ort.InferenceSession.create(new Uint8Array(modelBuffer), {
    executionProviders: ["wasm"],
    graphOptimizationLevel: "all"
  });
}

/**
 * FSA-Net 1x1 takes a batch of aligned 64x64 BGR face crops, normalized to
 * [-1, 1]. It outputs yaw, pitch, roll in degrees.
 */
export async function estimateHeadPoses(
  session: ort.InferenceSession,
  batch: Float32Array,
  count: number
): Promise<HeadPoseAngles[]> {
  if (count <= 0) return [];
  const tensor = new ort.Tensor("float32", batch, [count, 3, 64, 64]);
  const outputs = await session.run({ input: tensor });
  const output = outputs.output;
  if (!output) throw new Error("FSA-Net 没有返回姿态结果");
  const values = output.data as Float32Array;
  const poses: HeadPoseAngles[] = [];
  for (let index = 0; index < count; index += 1) {
    const yaw = values[index * 3];
    const rawPitch = values[index * 3 + 1];
    const roll = values[index * 3 + 2];
    if (
      !Number.isFinite(yaw) ||
      !Number.isFinite(rawPitch) ||
      !Number.isFinite(roll)
    ) {
      poses.push({ pitch: 0, yaw: 0, roll: 0 });
      continue;
    }
    poses.push({
      // Empirically, FSA-Net's pitch is positive for a head dropped toward the
      // desk in this top-corner view. Flip it so the product's convention is
      // "positive = looking up", which also makes calibration intuitive.
      pitch: Math.max(-90, Math.min(90, -rawPitch)),
      yaw: Math.max(-90, Math.min(90, yaw)),
      roll: Math.max(-90, Math.min(90, roll))
    });
  }
  return poses;
}

export function closeHeadPose(session: ort.InferenceSession | null): void {
  if (session) void session.release();
}
