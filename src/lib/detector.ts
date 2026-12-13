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
import type { InferenceSession } from "onnxruntime-web";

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
  maxFaces: 120,
  targetFps: 3,
  analysisWidth: 1920,
  minFaceHeight: 0.012,
  mirrored: false,
  showMesh: false,
  showLabels: true
};

export interface CreateEngineOptions {
  modelBuffer: ArrayBuffer;
}

export interface CreatedEngine {
  session: InferenceSession;
  delegate: "WASM";
}

export async function createVisionEngine(
  options: CreateEngineOptions
): Promise<CreatedEngine> {
  const session = await createYuNetSession(options.modelBuffer);
  return { session, delegate: "WASM" };
}

export interface HeadPoseEngineCallbacks {
  onFrame?: (snapshot: FrameSnapshot) => void;
  onError?: (error: Error) => void;
}

export class HeadPoseEngine {
  private readonly video: HTMLVideoElement;
  private readonly overlayCanvas: HTMLCanvasElement;
  private readonly session: InferenceSession;
  private readonly callbacks: HeadPoseEngineCallbacks;
  private readonly scratch = document.createElement("canvas");
  private readonly scratchCtx: CanvasRenderingContext2D | null;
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
  private blackFrameStreak = 0;

  constructor(
    video: HTMLVideoElement,
    overlayCanvas: HTMLCanvasElement,
    session: InferenceSession,
    config: EngineConfig,
    callbacks: HeadPoseEngineCallbacks = {}
  ) {
    this.video = video;
    this.overlayCanvas = overlayCanvas;
    this.session = session;
    this.config = config;
    this.callbacks = callbacks;
    this.scratchCtx = this.scratch.getContext("2d", {
      alpha: false,
      desynchronized: true,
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
  }

  close(): void {
    this.stop();
    closeYuNet(this.session);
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
      const pixels = this.scratchCtx.getImageData(0, 0, width, height).data;
      const result = await runYuNet(this.session, pixels, width, height);
      if (!this.running) return;

      const inferenceMs = result.preprocessMs + result.inferenceMs;
      const faces = this.extractFaces(result.detections, width, height);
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
      if (!this.running) return;
      const normalized =
        error instanceof Error ? error : new Error("视觉推理失败");
      console.error(normalized);
      this.callbacks.onError?.(normalized);
    } finally {
      this.detecting = false;
    }
  }

  private extractFaces(
    detections: YuNetDetection[],
    frameWidth: number,
    frameHeight: number
  ): DetectedFace[] {
    const faces: DetectedFace[] = [];

    for (const detection of detections) {
      if (detection.height < this.config.minFaceHeight) continue;
      // Head-pose math needs an isotropic coordinate system. Using x/width
      // and y/height would stretch vertical distances by the video aspect
      // ratio and turn nearly everyone into "looking down".
      const pixelKeypoints = detection.keypoints.map((point) => ({
        x: point.x * frameWidth,
        y: point.y * frameHeight
      }));
      const pose = headPoseFromKeypoints(pixelKeypoints);
      if (!pose) continue;

      const adjustedPitch = pose.pitch + this.config.pitchOffset;
      faces.push({
        x: detection.x,
        y: detection.y,
        width: detection.width,
        height: detection.height,
        pitch: pose.pitch,
        adjustedPitch,
        yaw: pose.yaw,
        roll: pose.roll,
        up: isHeadUp(adjustedPitch, this.config.threshold),
        confidence: detection.score,
        keypoints: this.config.showMesh
          ? detection.keypoints.map((point) => ({ x: point.x, y: point.y }))
          : undefined
      });
    }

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
