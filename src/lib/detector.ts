import {
  headPoseFromKeypoints,
  isHeadUp,
  smoothTowards,
  type Keypoint
} from "./headPose";
import { drawOverlay, type OverlayConfig } from "./overlay";
import {
  closeYuNet,
  createYuNetSession,
  runYuNet,
  type YuNetDetection
} from "./yunet";
import {
  closeHeadPose,
  createHeadPoseSession,
  estimateHeadPoses,
  type HeadPoseAngles
} from "./headPoseModel";
import {
  closeHeadDetector,
  createHeadDetectorSession,
  runHeadDetection,
  type HeadDetection
} from "./headDetector";
import type { InferenceSession } from "onnxruntime-web";

export interface DetectedFace {
  /** Normalized bounds in the camera frame (0..1). */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Head pose, positive pitch = looking up. */
  pitch: number;
  adjustedPitch: number;
  yaw: number;
  roll: number;
  up: boolean;
  /** False when a head was detected but no usable face was matched. */
  faceVisible: boolean;
  confidence: number;
  keypoints?: Keypoint[];
}

export interface FrameSnapshot {
  faces: DetectedFace[];
  faceCount: number;
  upCount: number;
  downCount: number;
  rate: number | null;
  smoothedRate: number | null;
  avgPitch: number | null;
  inferenceMs: number;
  fps: number;
  timestamp: number;
  videoWidth: number;
  videoHeight: number;
}

export interface EngineConfig extends OverlayConfig {
  threshold: number;
  pitchOffset: number;
  maxFaces: number;
  targetFps: number;
  analysisWidth: number;
  minFaceHeight: number;
}

export const DEFAULT_ENGINE_CONFIG: EngineConfig = {
  threshold: 0,
  pitchOffset: 0,
  maxFaces: 120,
  targetFps: 3,
  analysisWidth: 1920,
  minFaceHeight: 0.012,
  mirrored: false,
  showMesh: false,
  showLabels: true
};

export interface CreateEngineOptions {
  detectorModel: ArrayBuffer;
  poseModel: ArrayBuffer;
  headModel: ArrayBuffer;
}

export interface CreatedEngine {
  detector: InferenceSession;
  pose: InferenceSession | null;
  heads: InferenceSession | null;
  delegate: "WASM";
}

export async function createVisionEngine(
  options: CreateEngineOptions
): Promise<CreatedEngine> {
  const detector = await createYuNetSession(options.detectorModel);
  let pose: InferenceSession | null = null;
  let heads: InferenceSession | null = null;
  try {
    pose = await createHeadPoseSession(options.poseModel);
  } catch (error) {
    console.warn("FSA-Net 姿态模型不可用，将使用关键点估算。", error);
  }
  try {
    heads = await createHeadDetectorSession(options.headModel);
  } catch (error) {
    console.warn("人头检测模型不可用，将退回人脸框。", error);
  }
  return { detector, pose, heads, delegate: "WASM" };
}

export interface HeadPoseEngineCallbacks {
  onFrame?: (snapshot: FrameSnapshot) => void;
  onError?: (error: Error) => void;
}

interface RawFace {
  detection: YuNetDetection;
  keypoints: Keypoint[];
}

export class HeadPoseEngine {
  private readonly video: HTMLVideoElement;
  private readonly overlayCanvas: HTMLCanvasElement;
  private readonly detector: InferenceSession;
  private poseSession: InferenceSession | null;
  private poseEnabled: boolean;
  private headSession: InferenceSession | null;
  private headEnabled: boolean;
  private readonly callbacks: HeadPoseEngineCallbacks;
  private readonly scratch = document.createElement("canvas");
  private readonly scratchCtx: CanvasRenderingContext2D | null;
  private readonly poseCanvas = document.createElement("canvas");
  private readonly poseCtx: CanvasRenderingContext2D | null;
  private readonly headCanvas = document.createElement("canvas");
  private readonly headCtx: CanvasRenderingContext2D | null;
  private config: EngineConfig;
  private running = false;
  private detecting = false;
  private rafId = 0;
  private videoCallbackId = 0;
  private lastDetectAt = 0;
  private lastFrameAt = 0;
  private smoothedRate: number | null = null;
  private smoothedFps = 0;
  private smoothedInference = 0;
  private lastFaces: DetectedFace[] = [];
  private lastHeads: HeadDetection[] = [];
  private frameIndex = 0;
  private blackFrameStreak = 0;

  constructor(
    video: HTMLVideoElement,
    overlayCanvas: HTMLCanvasElement,
    detector: InferenceSession,
    pose: InferenceSession | null,
    heads: InferenceSession | null,
    config: EngineConfig,
    callbacks: HeadPoseEngineCallbacks = {}
  ) {
    this.video = video;
    this.overlayCanvas = overlayCanvas;
    this.detector = detector;
    this.poseSession = pose;
    this.poseEnabled = pose !== null;
    this.headSession = heads;
    this.headEnabled = heads !== null;
    this.config = config;
    this.callbacks = callbacks;
    this.scratchCtx = this.scratch.getContext("2d", {
      alpha: false,
      desynchronized: true,
      willReadFrequently: true
    });
    this.poseCanvas.width = 64;
    this.poseCanvas.height = 64;
    this.poseCtx = this.poseCanvas.getContext("2d", {
      alpha: false,
      willReadFrequently: true
    });
    this.headCanvas.width = 640;
    this.headCanvas.height = 640;
    this.headCtx = this.headCanvas.getContext("2d", {
      alpha: false,
      willReadFrequently: true
    });
  }

  updateConfig(next: Partial<EngineConfig>): void {
    this.config = { ...this.config, ...next };
    this.redrawLastFrame();
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.scheduleNext();
  }

  stop(): void {
    this.running = false;
    if (this.videoCallbackId && "cancelVideoFrameCallback" in this.video) {
      this.video.cancelVideoFrameCallback(this.videoCallbackId);
    }
    if (this.rafId) cancelAnimationFrame(this.rafId);
    this.videoCallbackId = 0;
    this.rafId = 0;
    this.lastHeads = [];
    this.frameIndex = 0;
  }

  close(): void {
    this.stop();
    closeYuNet(this.detector);
    closeHeadPose(this.poseSession);
    closeHeadDetector(this.headSession);
    this.poseSession = null;
    this.headSession = null;
  }

  get currentFaces(): DetectedFace[] {
    return this.lastFaces;
  }

  get delegate(): "WASM" {
    return "WASM";
  }

  private scheduleNext(): void {
    if (!this.running) return;
    if ("requestVideoFrameCallback" in this.video) {
      this.videoCallbackId = this.video.requestVideoFrameCallback(() => {
        this.handleFrame();
      });
    } else {
      this.rafId = requestAnimationFrame(() => this.handleFrame());
    }
  }

  private handleFrame = (): void => {
    if (!this.running) return;
    const now = performance.now();
    const minInterval = 1000 / Math.max(1, this.config.targetFps);
    const canRun =
      !this.detecting &&
      !document.hidden &&
      this.video.readyState >= 2 &&
      now - this.lastDetectAt >= minInterval;

    if (canRun) {
      this.lastDetectAt = now;
      void this.detect(now);
    }
    this.scheduleNext();
  };

  private async detect(now: number): Promise<void> {
    const videoWidth = this.video.videoWidth;
    const videoHeight = this.video.videoHeight;
    if (videoWidth < 2 || videoHeight < 2 || !this.scratchCtx) return;

    const longSide = Math.max(videoWidth, videoHeight);
    const scale = Math.min(1, this.config.analysisWidth / longSide);
    const width = Math.max(2, Math.round(videoWidth * scale));
    const height = Math.max(2, Math.round(videoHeight * scale));
    if (this.scratch.width !== width || this.scratch.height !== height) {
      this.scratch.width = width;
      this.scratch.height = height;
    }

    this.detecting = true;
    try {
      this.scratchCtx.drawImage(this.video, 0, 0, width, height);
      const started = performance.now();
      const result = await runYuNet(
        this.detector,
        this.scratchCtx.getImageData(0, 0, width, height).data,
        width,
        height
      );

      const rawFaces = this.collectFaces(result.detections, width, height);
      const poses = await this.runPose(rawFaces);
      let faces = this.assembleFaces(rawFaces, poses);

      this.frameIndex += 1;
      if (this.headEnabled && this.headSession && this.headCtx) {
        try {
          // yolo-head at 640 is the most expensive stage. Heads move slowly,
          // so run it every other frame and reuse the boxes in between.
          if (this.frameIndex % 2 === 1 || this.lastHeads.length === 0) {
            const headResult = await runHeadDetection(
              this.headSession,
              this.scratch,
              width,
              height,
              this.headCtx
            );
            this.lastHeads = headResult.heads.filter(
              (head) => head.height >= this.config.minFaceHeight
            );
          }
          if (this.lastHeads.length > 0) {
            faces = this.matchFacesToHeads(faces, this.lastHeads);
          }
        } catch (error) {
          console.warn("人头检测失败，退回人脸框。", error);
          this.headEnabled = false;
        }
      }

      const inferenceMs = performance.now() - started;
      if (!this.running) return;

      this.lastFaces = faces;
      const faceCount = faces.length;
      const upCount = faces.reduce((sum, face) => sum + (face.up ? 1 : 0), 0);
      const rate = faceCount > 0 ? upCount / faceCount : null;
      const elapsed = this.lastFrameAt > 0 ? now - this.lastFrameAt : 100;
      this.lastFrameAt = now;

      if (rate === null) {
        this.blackFrameStreak += 1;
        if (this.blackFrameStreak > 2) this.smoothedRate = null;
      } else {
        this.blackFrameStreak = 0;
        this.smoothedRate =
          this.smoothedRate === null
            ? rate
            : smoothTowards(this.smoothedRate, rate, elapsed, 900);
      }

      this.smoothedFps =
        this.smoothedFps === 0
          ? 1000 / Math.max(1, elapsed)
          : smoothTowards(this.smoothedFps, 1000 / Math.max(1, elapsed), elapsed, 1500);
      this.smoothedInference =
        this.smoothedInference === 0
          ? inferenceMs
          : smoothTowards(this.smoothedInference, inferenceMs, elapsed, 1500);

      const visibleFaces = faces.filter((face) => face.faceVisible);
      const avgPitch =
        visibleFaces.length > 0
          ? visibleFaces.reduce((sum, face) => sum + face.adjustedPitch, 0) /
            visibleFaces.length
          : null;

      const snapshot: FrameSnapshot = {
        faces,
        faceCount,
        upCount,
        downCount: faceCount - upCount,
        rate,
        smoothedRate: this.smoothedRate,
        avgPitch,
        inferenceMs: this.smoothedInference,
        fps: this.smoothedFps,
        timestamp: Date.now(),
        videoWidth,
        videoHeight
      };

      drawOverlay(this.overlayCanvas, snapshot, this.config);
      this.callbacks.onFrame?.(snapshot);
    } catch (error) {
      if (!this.running) return;
      const normalized =
        error instanceof Error ? error : new Error("视觉推理失败");
      console.error(normalized);
      this.callbacks.onError?.(normalized);
    } finally {
      this.detecting = false;
    }
  }

  private collectFaces(
    detections: YuNetDetection[],
    frameWidth: number,
    frameHeight: number
  ): RawFace[] {
    const raw: RawFace[] = [];
    for (const detection of detections) {
      if (detection.height < this.config.minFaceHeight) continue;
      if (detection.width <= 0 || detection.height <= 0) continue;
      raw.push({
        detection,
        keypoints: detection.keypoints.map((point) => ({
          x: point.x * frameWidth,
          y: point.y * frameHeight
        }))
      });
    }
    raw.sort((a, b) => b.detection.height - a.detection.height);
    return raw.slice(0, this.config.maxFaces);
  }

  private async runPose(
    faces: RawFace[]
  ): Promise<(HeadPoseAngles | null)[] | null> {
    if (
      !this.poseEnabled ||
      !this.poseSession ||
      !this.poseCtx ||
      faces.length === 0
    ) {
      return null;
    }

    // 64x64x3 floats per aligned crop. Reallocate only when the crowd grows.
    const batch = new Float32Array(faces.length * 3 * 64 * 64);

    for (let index = 0; index < faces.length; index += 1) {
      const { keypoints } = faces[index];
      const [rightEye, leftEye] = keypoints;
      if (!rightEye || !leftEye) return null;
      const eyeMidX = (rightEye.x + leftEye.x) / 2;
      const eyeMidY = (rightEye.y + leftEye.y) / 2;
      const eyeX = leftEye.x - rightEye.x;
      const eyeY = leftEye.y - rightEye.y;
      const interocular = Math.hypot(eyeX, eyeY);
      if (interocular < 2) return null;
      const angle = Math.atan2(eyeY, eyeX);
      const size = Math.max(24, interocular * 3.2);
      const sx = eyeMidX - size / 2;
      const sy = eyeMidY - size / 2;

      const ctx = this.poseCtx;
      ctx.save();
      ctx.clearRect(0, 0, 64, 64);
      ctx.translate(32, 32);
      ctx.rotate(-angle);
      ctx.drawImage(this.scratch, sx, sy, size, size, -32, -32, 64, 64);
      ctx.restore();

      const pixels = ctx.getImageData(0, 0, 64, 64).data;
      const offset = index * 3 * 64 * 64;
      for (let pixel = 0, source = 0; pixel < 64 * 64; pixel += 1, source += 4) {
        // FSA-Net was trained with BGR crops normalized to [-1, 1].
        batch[offset + pixel] = (pixels[source + 2] - 127.5) / 127.5;
        batch[offset + 64 * 64 + pixel] = (pixels[source + 1] - 127.5) / 127.5;
        batch[offset + 2 * 64 * 64 + pixel] = (pixels[source] - 127.5) / 127.5;
      }
    }

    try {
      return await estimateHeadPoses(this.poseSession, batch, faces.length);
    } catch (error) {
      console.warn("FSA-Net 运行失败，后续使用关键点估算。", error);
      this.poseEnabled = false;
      return null;
    }
  }

  private assembleFaces(
    faces: RawFace[],
    poses: (HeadPoseAngles | null)[] | null
  ): DetectedFace[] {
    return faces.map(({ detection, keypoints }, index) => {
      const fsa = poses?.[index] ?? null;
      let pitch: number;
      let yaw: number;
      let roll: number;

      if (fsa) {
        pitch = fsa.pitch;
        yaw = fsa.yaw;
        roll = fsa.roll;
      } else {
        const heuristic = headPoseFromKeypoints(keypoints);
        // The keypoint heuristic is only a fallback. In this top-corner view
        // its sign is inverted relative to the FSA convention; flip it so the
        // product keeps "positive = up".
        pitch = heuristic ? -heuristic.pitch : 0;
        yaw = heuristic?.yaw ?? 0;
        roll = heuristic?.roll ?? 0;
      }

      const adjustedPitch = pitch + this.config.pitchOffset;
      return {
        x: detection.x,
        y: detection.y,
        width: detection.width,
        height: detection.height,
        pitch,
        adjustedPitch,
        yaw,
        roll,
        up: isHeadUp(adjustedPitch, this.config.threshold),
        faceVisible: true,
        confidence: detection.score,
        keypoints: this.config.showMesh
          ? detection.keypoints.map((point) => ({ x: point.x, y: point.y }))
          : undefined
      };
    });
  }

  private matchFacesToHeads(
    faces: DetectedFace[],
    heads: HeadDetection[]
  ): DetectedFace[] {
    const used = new Set<number>();
    const matched: DetectedFace[] = heads.map((head) => {
      let bestIndex = -1;
      let bestDistance = Number.POSITIVE_INFINITY;
      const headCx = head.x + head.width / 2;
      const headCy = head.y + head.height / 2;
      faces.forEach((face, index) => {
        if (used.has(index) || face.confidence < 0.45) return;
        const faceCx = face.x + face.width / 2;
        const faceCy = face.y + face.height / 2;
        const marginX = head.width * 0.18;
        const marginY = head.height * 0.18;
        if (
          faceCx < head.x - marginX ||
          faceCx > head.x + head.width + marginX ||
          faceCy < head.y - marginY ||
          faceCy > head.y + head.height + marginY
        ) {
          return;
        }
        const distance =
          (faceCx - headCx) * (faceCx - headCx) +
          (faceCy - headCy) * (faceCy - headCy);
        if (distance < bestDistance) {
          bestDistance = distance;
          bestIndex = index;
        }
      });

      if (bestIndex >= 0) {
        used.add(bestIndex);
        const face = faces[bestIndex];
        return {
          ...face,
          x: head.x,
          y: head.y,
          width: head.width,
          height: head.height,
          confidence: head.score,
          faceVisible: true
        };
      }

      return {
        x: head.x,
        y: head.y,
        width: head.width,
        height: head.height,
        pitch: 0,
        adjustedPitch: 0,
        yaw: 0,
        roll: 0,
        up: false,
        faceVisible: false,
        confidence: head.score
      };
    });

    matched.sort((a, b) => a.x - b.x);
    return matched.slice(0, this.config.maxFaces);
  }

  private redrawLastFrame(): void {
    if (this.lastFaces.length === 0) return;
    drawOverlay(
      this.overlayCanvas,
      {
        faces: this.lastFaces,
        faceCount: this.lastFaces.length,
        upCount: this.lastFaces.filter((face) => face.up).length,
        downCount: this.lastFaces.filter((face) => !face.up).length,
        rate: null,
        smoothedRate: this.smoothedRate,
        avgPitch: null,
        inferenceMs: this.smoothedInference,
        fps: this.smoothedFps,
        timestamp: Date.now(),
        videoWidth: this.video.videoWidth,
        videoHeight: this.video.videoHeight
      },
      this.config
    );
  }
}
