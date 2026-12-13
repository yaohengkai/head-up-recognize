export interface SessionSample {
  /** Seconds since the session started. */
  t: number;
  /** Faces detected in the sample frame. */
  faces: number;
  /** Faces judged head-up in the sample frame. */
  up: number;
  /** Instantaneous head-up ratio, or null if no faces were visible. */
  rate: number | null;
  /** Mean raw pitch of visible faces. */
  pitch: number | null;
}

export interface SessionSummary {
  id: string;
  startedAt: number;
  endedAt: number;
  durationMs: number;
  /** Frames in which at least one face was detected. */
  framesWithFaces: number;
  /** All analysed frames. */
  frames: number;
  /** Sum of visible faces over all analysed frames. */
  faceObservations: number;
  upObservations: number;
  avgRate: number | null;
  coverage: number;
  peakRate: number | null;
  lowRate: number | null;
  avgPitch: number | null;
  threshold: number;
  samples: SessionSample[];
}

export interface FrameStatsInput {
  faces: number;
  up: number;
  rate: number | null;
  avgPitch: number | null;
}

const MAX_SAMPLES = 60 * 60 * 6;

export class SessionTracker {
  readonly startedAt: number;
  private threshold: number;
  private frames = 0;
  private framesWithFaces = 0;
  private faceObservations = 0;
  private upObservations = 0;
  private pitchObservations = 0;
  private pitchWeightedSum = 0;
  private lastSampleAt = 0;
  private samples: SessionSample[] = [];

  constructor(startedAt = Date.now(), threshold = -12) {
    this.startedAt = startedAt;
    this.threshold = threshold;
    this.lastSampleAt = startedAt;
  }

  setThreshold(threshold: number): void {
    this.threshold = threshold;
  }

  addFrame(input: FrameStatsInput, now = Date.now()): void {
    this.frames += 1;
    if (input.faces > 0) {
      this.framesWithFaces += 1;
      this.faceObservations += input.faces;
      this.upObservations += input.up;
      if (input.avgPitch !== null && Number.isFinite(input.avgPitch)) {
        this.pitchObservations += input.faces;
        this.pitchWeightedSum += input.avgPitch * input.faces;
      }
    }

    const elapsed = now - this.lastSampleAt;
    if (elapsed >= 1000 || now < this.lastSampleAt) {
      this.pushSample(now);
      // Keep a steady 1 Hz cadence even when frames arrive irregularly.
      this.lastSampleAt = now - (elapsed % 1000);
    }
  }

  private pushSample(now: number): void {
    if (this.samples.length >= MAX_SAMPLES) return;
    const t = Math.max(0, (now - this.startedAt) / 1000);
    const faces = this.lastFaces;
    const up = this.lastUp;
    const rate = faces > 0 ? up / faces : null;
    this.samples.push({
      t: Math.round(t * 10) / 10,
      faces,
      up,
      rate,
      pitch: this.lastPitch
    });
  }

  private lastFaces = 0;
  private lastUp = 0;
  private lastPitch: number | null = null;

  /** Called before addFrame so the 1 Hz sample reflects the latest frame. */
  setLatest(input: FrameStatsInput): void {
    this.lastFaces = input.faces;
    this.lastUp = input.up;
    this.lastPitch = input.avgPitch;
  }

  add(input: FrameStatsInput, now = Date.now()): void {
    this.setLatest(input);
    this.addFrame(input, now);
  }

  getSamples(): SessionSample[] {
    return this.samples;
  }

  get liveRate(): number | null {
    return this.faceObservations > 0
      ? this.upObservations / this.faceObservations
      : null;
  }

  get liveFrames(): number {
    return this.frames;
  }

  get coverage(): number {
    return this.frames > 0 ? this.framesWithFaces / this.frames : 0;
  }

  get totalFaceObservations(): number {
    return this.faceObservations;
  }

  summarize(endedAt = Date.now()): SessionSummary {
    const avgRate =
      this.faceObservations > 0
        ? this.upObservations / this.faceObservations
        : null;

    const rated = this.samples.filter(
      (sample): sample is SessionSample & { rate: number } =>
        sample.rate !== null && sample.faces > 0
    );

    // Smooth short spikes before reporting best/worst periods.
    const windowSize = 5;
    const windows: number[] = [];
    for (let i = 0; i + windowSize <= rated.length; i += 1) {
      let faceSum = 0;
      let upSum = 0;
      for (let j = 0; j < windowSize; j += 1) {
        faceSum += rated[i + j].faces;
        upSum += rated[i + j].up;
      }
      if (faceSum > 0) windows.push(upSum / faceSum);
    }

    return {
      id: `${this.startedAt}`,
      startedAt: this.startedAt,
      endedAt,
      durationMs: Math.max(0, endedAt - this.startedAt),
      framesWithFaces: this.framesWithFaces,
      frames: this.frames,
      faceObservations: this.faceObservations,
      upObservations: this.upObservations,
      avgRate,
      coverage: this.frames > 0 ? this.framesWithFaces / this.frames : 0,
      peakRate: windows.length > 0 ? Math.max(...windows) : null,
      lowRate: windows.length > 0 ? Math.min(...windows) : null,
      avgPitch:
        this.pitchObservations > 0
          ? this.pitchWeightedSum / this.pitchObservations
          : null,
      threshold: this.threshold,
      samples: this.samples
    };
  }
}

export interface TrendPoint {
  t: number;
  rate: number;
  faces: number;
  up: number;
}

/**
 * Compresses 1 Hz samples into weighted, fixed-width buckets so a 90-minute
 * lecture can be drawn in a few hundred SVG points without losing trends.
 */
export function compressTrend(
  samples: SessionSample[],
  maxPoints = 120
): TrendPoint[] {
  const usable = samples.filter(
    (sample): sample is SessionSample & { rate: number } =>
      sample.rate !== null && sample.faces > 0
  );
  if (usable.length === 0) return [];
  if (usable.length <= maxPoints) {
    return usable.map((sample) => ({
      t: sample.t,
      rate: sample.rate,
      faces: sample.faces,
      up: sample.up
    }));
  }

  const bucketSize = Math.ceil(usable.length / maxPoints);
  const points: TrendPoint[] = [];
  for (let i = 0; i < usable.length; i += bucketSize) {
    const bucket = usable.slice(i, i + bucketSize);
    let faces = 0;
    let up = 0;
    for (const sample of bucket) {
      faces += sample.faces;
      up += sample.up;
    }
    points.push({
      t: bucket[bucket.length - 1].t,
      rate: faces > 0 ? up / faces : 0,
      faces,
      up
    });
  }
  return points;
}

export function formatPercent(value: number | null, digits = 0): string {
  if (value === null || !Number.isFinite(value)) return "—";
  return `${(value * 100).toFixed(digits)}%`;
}

export function formatClock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  }
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  if (hours > 0) return `${hours} 小时 ${minutes} 分`;
  if (minutes > 0) return `${minutes} 分 ${total % 60} 秒`;
  return `${total} 秒`;
}

export function formatDateTime(timestamp: number): string {
  const date = new Date(timestamp);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}/${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function makeSessionId(startedAt: number): string {
  const date = new Date(startedAt);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

export function downloadText(
  filename: string,
  text: string,
  mime = "text/plain;charset=utf-8"
): void {
  const blob = new Blob(["\ufeff", text], { type: mime });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function samplesToCsv(summary: SessionSummary): string {
  const header = [
    "秒",
    "检测人头数",
    "抬头人头数",
    "抬头率(%)",
    "平均俯仰角(度)",
    `判定阈值(度)`,
    "时刻"
  ].join(",");

  const start = new Date(summary.startedAt).getTime();
  const rows = summary.samples.map((sample) => {
    const stamp = new Date(start + sample.t * 1000);
    return [
      sample.t.toFixed(1),
      sample.faces,
      sample.up,
      sample.rate === null ? "" : (sample.rate * 100).toFixed(1),
      sample.pitch === null ? "" : sample.pitch.toFixed(1),
      summary.threshold.toFixed(1),
      stamp.toLocaleTimeString("zh-CN", { hour12: false })
    ].join(",");
  });

  const foot = [
    "汇总",
    "",
    "",
    "",
    "",
    "",
    `平均抬头率 ${summary.avgRate === null ? "—" : `${(summary.avgRate * 100).toFixed(1)}%`} · 时长 ${formatDuration(summary.durationMs)} · 画面覆盖 ${(summary.coverage * 100).toFixed(0)}%`
  ].join(",");

  return [header, ...rows, foot].join("\n");
}
