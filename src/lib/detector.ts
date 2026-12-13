import {
  headPoseFromKeypoints,
  headPoseFromMatrix,
  isHeadUp,
  smoothTowards,
  type Keypoint
} from "./headPose";
import { drawOverlay, type OverlayConfig } from "./overlay";
import type {
  Detection,
  FaceDetector,
  FaceLandmarker,
  FaceLandmarkerResult,
  NormalizedLandmark
} from "@mediapipe/tasks-vision";

export interface DetectedFace {
  /** Normalized bounds in the camera frame (0..1). */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Estimated pitch relative to the camera. Positive = looking up. */
  pitch: number;
  adjustedPitch: number;
  yaw: number;
  roll: number;
  up: boolean;
  confidence: number;
  /** How this face's pitch was obtained. */
  source: "pose" | "keypoints";
  keypoints?: Keypoint[];
}

export interface FrameSnapshot {
  faces: DetectedFace[];
  faceCount: number;
  upCount: number;
  downCount: number;
  /** Instantaneous ratio, null when the frame contains no face. */
  rate: number | null;
  /** Time-smoothed ratio, null when the frame contains no face. */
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
  threshold: -12,
  pitchOffset: 0,
  maxFaces: 20,
  targetFps: 8,
  analysisWidth: 960,
  minFaceHeight: 0.03,
  mirrored: false,
  showMesh: false,
  showLabels: true
};

export interface CreateEnginesOptions {
  detectorModel: ArrayBuffer;
  landmarkerModel: ArrayBuffer;
}

export interface CreatedEngines {
  detector: FaceDetector;
  landmarker: FaceLandmarker | null;
  delegate: "GPU" | "CPU";
}

interface Pose {
  pitch: number;
  yaw: number;
  roll: number;
}

function poseFromMatrix(data: number[] | undefined): Pose | null {
  if (!data) return null;
  const pose = headPoseFromMatrix(data);
  return pose ? { pitch: pose.pitch, yaw: pose.yaw, roll: pose.roll } : null;
}

function overlapScore(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number }
): number {
  const left = Math.max(a.x, b.x);
  const top = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const bottom = Math.min(a.y + a.height, b.y + b.height);
  if (right <= left || bottom <= top) return 0;
  const intersection = (right - left) * (bottom - top);
  const minArea = Math.min(
    a.width * a.height,
    b.width * b.height
  );
  return minArea > 0 ? intersection / minArea : 0;
}

async function createDetector(
  vision: typeof import("@mediapipe/tasks-vision"),
  fileset: Awaited<ReturnType<typeof vision.FilesetResolver.forVisionTasks>>,
  modelBuffer: ArrayBuffer
): Promise<{ detector: FaceDetector; delegate: "GPU" | "CPU" }> {
  const common = {
    runningMode: "VIDEO" as const,
    minDetectionConfidence: 0.28,
    minSuppressionThreshold: 0.3
  };
  try {
    const detector = await vision.FaceDetector.createFromOptions(fileset, {
      ...common,
      baseOptions: {
        modelAssetBuffer: new Uint8Array(modelBuffer),
        delegate: "GPU"
      }
    });
    return { detector, delegate: "GPU" };
  } catch (gpuError) {
    console.warn("人脸检测 GPU 初始化失败，回退到 CPU。", gpuError);
    const detector = await vision.FaceDetector.createFromOptions(fileset, {
      ...common,
      baseOptions: {
        modelAssetBuffer: new Uint8Array(modelBuffer),
        delegate: "CPU"
      }
    });
    return { detector, delegate: "CPU" };
  }
}

async function createLandmarker(
  vision: typeof import("@mediapipe/tasks-vision"),
  fileset: Awaited<ReturnType<typeof vision.FilesetResolver.forVisionTasks>>,
  modelBuffer: ArrayBuffer
): Promise<{ landmarker: FaceLandmarker; delegate: "GPU" | "CPU" }> {
  const common = {
    runningMode: "VIDEO" as const,
    numFaces: 20,
    minFaceDetectionConfidence: 0.3,
    minFacePresenceConfidence: 0.3,
    minTrackingConfidence: 0.3,
    outputFaceBlendshapes: false,
    outputFacialTransformationMatrixes: true
  };
  try {
    const landmarker = await vision.FaceLandmarker.createFromOptions(fileset, {
      ...common,
      baseOptions: {
        modelAssetBuffer: new Uint8Array(modelBuffer),
        delegate: "GPU"
      }
    });
    return { landmarker, delegate: "GPU" };
  } catch (gpuError) {
    console.warn("姿态模型 GPU 初始化失败，回退到 CPU。", gpuError);
    const landmarker = await vision.FaceLandmarker.createFromOptions(fileset, {
      ...common,
      baseOptions: {
        modelAssetBuffer: new Uint8Array(modelBuffer),
        delegate: "CPU"
      }
    });
    return { landmarker, delegate: "CPU" };
  }
}

export async function createVisionEngines(
  options: CreateEnginesOptions
): Promise<CreatedEngines> {
  const vision = await import("@mediapipe/tasks-vision");
  const wasmBase = `${import.meta.env.BASE_URL}models/wasm`;
  const fileset = await vision.FilesetResolver.forVisionTasks(wasmBase);

  const detectorResult = await createDetector(
    vision,
    fileset,
    options.detectorModel
  );
  let landmarker: FaceLandmarker | null = null;
  try {
    const created = await createLandmarker(
      vision,
      fileset,
      options.landmarkerModel
    );
    landmarker = created.landmarker;
  } catch (error) {
    // The detector alone still gives complete head-up counts, just with a
    // slightly less precise pitch estimate.
    console.warn("三维姿态模型不可用，使用面部关键点估算。", error);
  }

  return {
    detector: detectorResult.detector,
    landmarker,
    delegate: detectorResult.delegate
  };
}

export interface HeadPoseEngineCallbacks {
  onFrame?: (snapshot: FrameSnapshot) => void;
  onError?: (error: Error) => void;
}

export class HeadPoseEngine {
  private readonly video: HTMLVideoElement;
  private readonly overlayCanvas: HTMLCanvasElement;
  private readonly detector: FaceDetector;
  private landmarker: FaceLandmarker | null;
  private landmarkerEnabled: boolean;
  private readonly callbacks: HeadPoseEngineCallbacks;
  private readonly scratch = document.createElement("canvas");
  private readonly scratchCtx: CanvasRenderingContext2D | null;
  private config: EngineConfig;
  private running = false;
  private busy = false;
  private rafId = 0;
  private videoCallbackId = 0;
  private lastDetectAt = 0;
  private lastTimestamp = 0;
  private lastFrameAt = 0;
  private smoothedRate: number | null = null;
  private smoothedFps = 0;
  private smoothedInference = 0;
  private lastFaces: DetectedFace[] = [];
  private lastLandmarkerResult: FaceLandmarkerResult | null = null;
  private frameIndex = 0;
  private blackFrameStreak = 0;

  constructor(
    video: HTMLVideoElement,
    overlayCanvas: HTMLCanvasElement,
    detector: FaceDetector,
    landmarker: FaceLandmarker | null,
    config: EngineConfig,
    callbacks: HeadPoseEngineCallbacks = {}
  ) {
    this.video = video;
    this.overlayCanvas = overlayCanvas;
    this.detector = detector;
    this.landmarker = landmarker;
    this.landmarkerEnabled = landmarker !== null;
    this.config = config;
    this.callbacks = callbacks;
    this.scratchCtx = this.scratch.getContext("2d", {
      alpha: false,
      desynchronized: true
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
    this.lastLandmarkerResult = null;
    this.frameIndex = 0;
  }

  close(): void {
    this.stop();
    this.detector.close();
    this.landmarker?.close();
    this.landmarker = null;
  }

  get currentFaces(): DetectedFace[] {
    return this.lastFaces;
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
      !this.busy &&
      !document.hidden &&
      this.video.readyState >= 2 &&
      now - this.lastDetectAt >= minInterval;

    if (canRun) {
      this.lastDetectAt = now;
      this.detect(now);
    }

    this.scheduleNext();
  };

  private detect(now: number): void {
    const videoWidth = this.video.videoWidth;
    const videoHeight = this.video.videoHeight;
    if (videoWidth < 2 || videoHeight < 2 || !this.scratchCtx) {
      return;
    }

    this.busy = true;
    try {
      const longSide = Math.max(videoWidth, videoHeight);
      const scale = Math.min(1, this.config.analysisWidth / longSide);
      const width = Math.max(2, Math.round(videoWidth * scale));
      const height = Math.max(2, Math.round(videoHeight * scale));
      if (this.scratch.width !== width || this.scratch.height !== height) {
        this.scratch.width = width;
        this.scratch.height = height;
      }
      this.scratchCtx.drawImage(this.video, 0, 0, width, height);

      const timestamp = Math.max(now, this.lastTimestamp + 1);
      this.lastTimestamp = timestamp;
      this.frameIndex += 1;
      const started = performance.now();
      const detections = this.detector.detectForVideo(this.scratch, timestamp);
      // Accurate 3D pose is useful but expensive; 3–6 Hz is plenty for a
      // head-up metric, while the lightweight detector runs every frame.
      if (
        this.landmarker &&
        this.landmarkerEnabled &&
        (this.frameIndex % 2 === 1 || this.lastLandmarkerResult === null)
      ) {
        try {
          this.lastLandmarkerResult = this.landmarker.detectForVideo(
            this.scratch,
            timestamp
          );
        } catch (error) {
          console.warn("三维姿态模型运行失败，后续使用关键点估算。", error);
          this.landmarkerEnabled = false;
          this.lastLandmarkerResult = null;
        }
      }
      const landmarks = this.lastLandmarkerResult;
      const inferenceMs = performance.now() - started;

      const faces = this.extractFaces(detections.detections, landmarks, width, height);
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

      const avgPitch =
        faceCount > 0
          ? faces.reduce((sum, face) => sum + face.adjustedPitch, 0) / faceCount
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
      const normalized =
        error instanceof Error ? error : new Error("视觉推理失败");
      console.error(normalized);
      this.callbacks.onError?.(normalized);
    } finally {
      this.busy = false;
    }
  }

  private extractFaces(
    detections: Detection[],
    landmarkerResult: FaceLandmarkerResult | null,
    frameWidth: number,
    frameHeight: number
  ): DetectedFace[] {
    interface LandmarkerFace {
      box: { x: number; y: number; width: number; height: number };
      landmarks: NormalizedLandmark[];
      matrix: number[] | undefined;
    }

    const landmarkerFaces: LandmarkerFace[] = [];
    if (landmarkerResult) {
      landmarkerResult.faceLandmarks.forEach((landmarks, index) => {
        let minX = 1;
        let minY = 1;
        let maxX = 0;
        let maxY = 0;
        for (const point of landmarks) {
          minX = Math.min(minX, point.x);
          maxX = Math.max(maxX, point.x);
          minY = Math.min(minY, point.y);
          maxY = Math.max(maxY, point.y);
        }
        landmarkerFaces.push({
          box: {
            x: minX,
            y: minY,
            width: Math.max(0, maxX - minX),
            height: Math.max(0, maxY - minY)
          },
          landmarks,
          matrix: landmarkerResult.facialTransformationMatrixes?.[index]?.data
        });
      });
    }
    const usedLandmarker = new Set<number>();
    const faces: DetectedFace[] = [];

    for (const detection of detections) {
      const box = detection.boundingBox;
      if (!box || box.width <= 0 || box.height <= 0) continue;
      const normalized = {
        x: box.originX / frameWidth,
        y: box.originY / frameHeight,
        width: box.width / frameWidth,
        height: box.height / frameHeight
      };
      if (normalized.height < this.config.minFaceHeight) continue;

      let bestIndex = -1;
      let bestOverlap = 0;
      landmarkerFaces.forEach((candidate, index) => {
        if (usedLandmarker.has(index)) return;
        const score = overlapScore(normalized, candidate.box);
        if (score > bestOverlap) {
          bestOverlap = score;
          bestIndex = index;
        }
      });

      let pose: Pose | null = null;
      let source: "pose" | "keypoints" = "keypoints";
      if (bestIndex >= 0 && bestOverlap >= 0.3) {
        pose = poseFromMatrix(landmarkerFaces[bestIndex].matrix);
        if (pose) {
          usedLandmarker.add(bestIndex);
          source = "pose";
        }
      }
      if (!pose) {
        pose = headPoseFromKeypoints(detection.keypoints);
      }
      if (!pose) continue;

      const adjustedPitch = pose.pitch + this.config.pitchOffset;
      faces.push({
        x: Math.max(0, normalized.x),
        y: Math.max(0, normalized.y),
        width: Math.min(1, normalized.x + normalized.width) - Math.max(0, normalized.x),
        height: Math.min(1, normalized.y + normalized.height) - Math.max(0, normalized.y),
        pitch: pose.pitch,
        adjustedPitch,
        yaw: pose.yaw,
        roll: pose.roll,
        up: isHeadUp(adjustedPitch, this.config.threshold),
        confidence: detection.categories[0]?.score ?? 0,
        source,
        keypoints: this.config.showMesh
          ? detection.keypoints.map((point) => ({ x: point.x, y: point.y }))
          : undefined
      });
    }

    // Add high-quality landmarker faces that the lightweight detector missed.
    landmarkerFaces.forEach((candidate, index) => {
      if (usedLandmarker.has(index)) return;
      const duplicate = faces.some((face) => overlapScore(face, candidate.box) >= 0.3);
      if (duplicate) return;
      const pose = poseFromMatrix(candidate.matrix);
      if (!pose) return;
      if (candidate.box.height < this.config.minFaceHeight) return;
      const adjustedPitch = pose.pitch + this.config.pitchOffset;
      faces.push({
        x: candidate.box.x,
        y: candidate.box.y,
        width: candidate.box.width,
        height: candidate.box.height,
        pitch: pose.pitch,
        adjustedPitch,
        yaw: pose.yaw,
        roll: pose.roll,
        up: isHeadUp(adjustedPitch, this.config.threshold),
        confidence: 0.5,
        source: "pose"
      });
    });

    faces.sort((a, b) => b.height - a.height || a.x - b.x);
    return faces.slice(0, this.config.maxFaces).sort((a, b) => a.x - b.x);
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
