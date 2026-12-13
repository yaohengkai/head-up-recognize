export interface Keypoint {
  x: number;
  y: number;
}

export interface KeypointPose {
  pitch: number;
  yaw: number;
  roll: number;
  /** Diagnostic score: eye→nose distance normalized by interocular distance. */
  verticalScore: number;
  /** Diagnostic score: nose sideways offset normalized by interocular distance. */
  yawScore: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * YuNet returns five landmarks per face:
 * right eye, left eye, nose tip, right mouth corner, left mouth corner.
 *
 * A head pitch changes how far the nose tip projects below the eye line
 * relative to the interocular distance. Normalizing by interocular distance
 * makes the score scale-invariant; the yaw correction compensates for the
 * foreshortening of that distance when a face turns sideways. This is less
 * precise than a full 3D landmark fit but keeps profile and looking-down
 * faces in the denominator instead of silently dropping them.
 *
 * IMPORTANT: pass keypoints in an isotropic coordinate system (pixels, or
 * x/width and y/width). Normalizing x by width and y by height stretches
 * vertical distances by the aspect ratio and makes everyone look down.
 */
export function headPoseFromKeypoints(keypoints: Keypoint[]): KeypointPose | null {
  if (!keypoints || keypoints.length < 4) return null;
  const [rightEye, leftEye, nose] = keypoints;
  const eyeMidX = (rightEye.x + leftEye.x) / 2;
  const eyeMidY = (rightEye.y + leftEye.y) / 2;
  const eyeX = leftEye.x - rightEye.x;
  const eyeY = leftEye.y - rightEye.y;
  const interocular = Math.hypot(eyeX, eyeY);
  if (interocular < 1e-5) return null;

  // Project the nose offset onto the eye-line normal and eye-line direction so
  // the score stays meaningful when the head is rolled.
  const normalX = -eyeY / interocular;
  const normalY = eyeX / interocular;
  const noseDx = nose.x - eyeMidX;
  const noseDy = nose.y - eyeMidY;
  const verticalScore = (noseDx * normalX + noseDy * normalY) / interocular;
  const yawScore =
    (noseDx * (eyeX / interocular) + noseDy * (eyeY / interocular)) /
    interocular;

  const yawClamped = clamp(yawScore, -2.5, 2.5);
  const corrected = verticalScore * Math.sqrt(1 + yawClamped * yawClamped);

  // Empirical mapping from keypoint geometry to degrees. The absolute zero is
  // approximate; the in-app calibration applies a user offset.
  const pitch = clamp((0.42 - corrected) * 55, -55, 35);
  const yaw = clamp((Math.atan(yawClamped) * 180) / Math.PI, -85, 85);
  const roll =
    (Math.atan2(leftEye.y - rightEye.y, leftEye.x - rightEye.x) * 180) /
    Math.PI;

  return {
    pitch,
    yaw,
    roll,
    verticalScore,
    yawScore
  };
}

export function isHeadUp(pitch: number, threshold: number): boolean {
  return pitch >= threshold;
}

/** Time-aware exponential smoothing for angles and rates. */
export function smoothTowards(
  previous: number,
  next: number,
  deltaMs: number,
  halfLifeMs: number
): number {
  if (!Number.isFinite(previous)) return next;
  if (deltaMs <= 0 || halfLifeMs <= 0) return next;
  const alpha = 1 - Math.pow(0.5, deltaMs / halfLifeMs);
  return previous + (next - previous) * alpha;
}

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[middle - 1] + sorted[middle]) / 2
    : sorted[middle];
}
