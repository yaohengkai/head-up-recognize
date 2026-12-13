import { describe, expect, it } from "vitest";
import {
  headPoseFromKeypoints,
  isHeadUp,
  median,
  smoothTowards
} from "../src/lib/headPose";

const frontal = [
  { x: 0.44, y: 0.18 },
  { x: 0.55, y: 0.18 },
  { x: 0.5, y: 0.23 },
  { x: 0.47, y: 0.27 },
  { x: 0.53, y: 0.27 }
];

function shiftNose(keypoints: typeof frontal, dy: number) {
  return keypoints.map((point, index) =>
    index === 2 ? { x: point.x, y: point.y + dy } : point
  );
}

describe("headPoseFromKeypoints", () => {
  it("estimates a near-zero pitch for a neutral frontal face", () => {
    const pose = headPoseFromKeypoints(frontal);
    expect(pose).not.toBeNull();
    expect(Math.abs(pose!.pitch)).toBeLessThan(6);
  });

  it("gives a positive pitch when the nose moves up (head up)", () => {
    const pose = headPoseFromKeypoints(shiftNose(frontal, -0.03));
    expect(pose!.pitch).toBeGreaterThan(10);
    expect(pose!.pitch).toBeGreaterThan(headPoseFromKeypoints(frontal)!.pitch);
  });

  it("gives a negative pitch when the nose moves down (head down)", () => {
    const pose = headPoseFromKeypoints(shiftNose(frontal, 0.03));
    expect(pose!.pitch).toBeLessThan(-10);
  });

  it("keeps the vertical score when the whole face is rolled", () => {
    const angle = (20 * Math.PI) / 180;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const rolled = frontal.map((point) => ({
      x: point.x * cos - point.y * sin,
      y: point.x * sin + point.y * cos
    }));
    const neutral = headPoseFromKeypoints(frontal)!;
    const rotated = headPoseFromKeypoints(rolled)!;
    expect(Math.abs(rotated.verticalScore - neutral.verticalScore)).toBeLessThan(
      0.02
    );
  });

  it("is invariant to a uniform pixel scale", () => {
    const pixels = frontal.map((point) => ({
      x: point.x * 1920,
      y: point.y * 1920
    }));
    const pose = headPoseFromKeypoints(pixels)!;
    const normalized = headPoseFromKeypoints(frontal)!;
    expect(pose.pitch).toBeCloseTo(normalized.pitch, 3);
    expect(pose.yaw).toBeCloseTo(normalized.yaw, 3);
  });

  it("reports roll from the eye line", () => {
    const pose = headPoseFromKeypoints([
      { x: 0.4, y: 0.2 },
      { x: 0.5, y: 0.25 },
      { x: 0.45, y: 0.3 },
      { x: 0.42, y: 0.34 },
      { x: 0.48, y: 0.34 }
    ])!;
    expect(Math.abs(pose.roll)).toBeGreaterThan(10);
  });

  it("rejects degenerate eye points", () => {
    expect(
      headPoseFromKeypoints([
        { x: 0.5, y: 0.5 },
        { x: 0.5, y: 0.5 },
        { x: 0.5, y: 0.6 },
        { x: 0.5, y: 0.7 }
      ])
    ).toBeNull();
  });
});

describe("helpers", () => {
  it("classifies head-up against the threshold", () => {
    expect(isHeadUp(-10, -12)).toBe(true);
    expect(isHeadUp(-14, -12)).toBe(false);
  });

  it("smooths toward the next value", () => {
    const first = smoothTowards(0, 1, 100, 500);
    const second = smoothTowards(first, 1, 100, 500);
    expect(first).toBeGreaterThan(0);
    expect(second).toBeGreaterThan(first);
    expect(second).toBeLessThan(1);
  });

  it("computes medians", () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([])).toBeNull();
  });
});
