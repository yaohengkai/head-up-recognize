import { describe, expect, it } from "vitest";
import {
  SessionTracker,
  compressTrend,
  samplesToCsv,
  type SessionSample
} from "../src/lib/metrics";

function feed(
  tracker: SessionTracker,
  faces: number,
  up: number,
  seconds: number,
  start: number
) {
  for (let i = 0; i < seconds * 8; i += 1) {
    tracker.add(
      {
        faces,
        up,
        rate: faces > 0 ? up / faces : null,
        avgPitch: faces > 0 ? 3 : null
      },
      start + i * 125
    );
  }
}

describe("SessionTracker", () => {
  it("aggregates face-weighted head-up ratios", () => {
    const start = 1_700_000_000_000;
    const tracker = new SessionTracker(start, -12);
    feed(tracker, 4, 3, 4, start);
    const summary = tracker.summarize(start + 4000);
    expect(summary.avgRate).toBeCloseTo(0.75, 3);
    expect(summary.faceObservations).toBeGreaterThan(0);
    expect(summary.coverage).toBe(1);
    expect(summary.samples.length).toBeGreaterThanOrEqual(3);
  });

  it("keeps no-face frames out of the ratio but in coverage", () => {
    const start = 1_700_000_000_000;
    const tracker = new SessionTracker(start, -12);
    feed(tracker, 2, 2, 2, start);
    feed(tracker, 0, 0, 2, start + 2000);
    const summary = tracker.summarize(start + 4000);
    expect(summary.avgRate).toBe(1);
    expect(summary.coverage).toBeCloseTo(0.5, 1);
    expect(summary.samples.some((sample) => sample.rate === null)).toBe(true);
  });

  it("uses the updated threshold in its summary", () => {
    const start = 1_700_000_000_000;
    const tracker = new SessionTracker(start, -12);
    tracker.setThreshold(5);
    expect(tracker.summarize(start).threshold).toBe(5);
  });
});

describe("trend + CSV", () => {
  const samples: SessionSample[] = Array.from({ length: 100 }, (_, index) => ({
    t: index,
    faces: 4,
    up: index % 2 === 0 ? 3 : 1,
    rate: index % 2 === 0 ? 0.75 : 0.25,
    pitch: 2
  }));

  it("compresses long sessions to a bounded number of points", () => {
    const trend = compressTrend(samples, 20);
    expect(trend.length).toBeLessThanOrEqual(20);
    expect(trend.length).toBeGreaterThan(0);
    expect(trend[trend.length - 1].t).toBe(99);
  });

  it("exports a UTF-8-friendly CSV with a summary row", () => {
    const summary = {
      id: "1",
      startedAt: 1_700_000_000_000,
      endedAt: 1_700_000_100_000,
      durationMs: 100_000,
      framesWithFaces: 800,
      frames: 800,
      faceObservations: 3200,
      upObservations: 1600,
      avgRate: 0.5,
      coverage: 1,
      peakRate: 0.75,
      lowRate: 0.25,
      avgPitch: 2,
      threshold: -12,
      samples
    };
    const csv = samplesToCsv(summary);
    expect(csv.split("\n")[0]).toContain("抬头率");
    expect(csv).toContain("汇总");
    expect(csv).toContain("50.0%");
  });
});
