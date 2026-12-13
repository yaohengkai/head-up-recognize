export interface HeadPose {
  /** Positive = looking up relative to the camera. Degrees. */
  pitch: number;
  /** Positive = looking toward the camera's right. Degrees. */
  yaw: number;
  /** Positive = rolling toward the camera's right. Degrees. */
  roll: number;
  /** Unit look direction in MediaPipe camera space (x right, y up, z toward viewer). */
  forward: [number, number, number];
}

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

const RAD_TO_DEG = 180 / Math.PI;
const DEG_TO_RAD = Math.PI / 180;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * MediaPipe's facial transformation matrix is column-major. Its first three
 * columns are the face's local right/up/forward axes expressed in camera
 * space, where the canonical face looks toward +Z. Reading the forward axis
 * directly gives a stable, calibration-free pitch estimate.
 */
export function headPoseFromMatrix(matrix: ArrayLike<number>): HeadPose | null {
  if (!matrix || matrix.length < 12) return null;

  // Column 0: face right. Column 1: face up. Column 2: face forward.
  const fx = matrix[8];
  const fy = matrix[9];
  const fz = matrix[10];
  const ux = matrix[4];
  const uy = matrix[5];
  const rz = matrix[2];

  const fLen = Math.hypot(fx, fy, fz);
  if (!Number.isFinite(fLen) || fLen < 1e-6) return null;

  const nx = fx / fLen;
  const ny = fy / fLen;
  const nz = fz / fLen;

  // Guard against a degenerate/reflected basis.
  const upLen = Math.hypot(ux, uy, rz);
  const upY = upLen > 1e-6 ? uy / upLen : 1;

  return {
    pitch: Math.asin(clamp(ny, -1, 1)) * RAD_TO_DEG,
    yaw: Math.atan2(nx, nz) * RAD_TO_DEG,
    roll: Math.atan2(ux, upY) * RAD_TO_DEG,
    forward: [nx, ny, nz]
  };
}

/**
 * Some browsers/devices can mount the camera upside down (rare, but happens
 * with Continuity Camera and certain USB capture cards). In that case the
 * vertical sign of pitch is inverted; this normalizes it.
 */
export function normalizePitch(pitch: number, inverted: boolean): number {
  return inverted ? -pitch : pitch;
}

export function isHeadUp(pitch: number, threshold: number): boolean {
  return pitch >= threshold;
}

export function degreesToRadians(deg: number): number {
  return deg * DEG_TO_RAD;
}

export function radiansToDegrees(rad: number): number {
  return rad * RAD_TO_DEG;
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

/**
 * The full-range BlazeFace detector returns six landmarks:
 * right eye, left eye, nose tip, mouth center, right ear, left ear.
 *
 * A head pitch changes how far the nose tip projects below the eye line
 * relative to the interocular distance. Normalizing by interocular distance
 * makes the score scale-invariant; the yaw correction compensates for the
 * foreshortening of that distance when a face turns sideways. This is less
 * precise than a full 3D landmark fit but keeps profile and looking-down faces
 * in the denominator instead of silently dropping them.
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
  const yawScore = (noseDx * (eyeX / interocular) + noseDy * (eyeY / interocular)) / interocular;
  const yawClamped = clamp(yawScore, -2.5, 2.5);
  const corrected = verticalScore * Math.sqrt(1 + yawClamped * yawClamped);

  // Empirical mapping from the keypoint geometry to degrees. The absolute
  // zero is approximate; the in-app calibration applies a user offset.
  const pitch = clamp((0.42 - corrected) * 55, -55, 35);
  const yaw = clamp((Math.atan(yawClamped) * 180) / Math.PI, -85, 85);
  const roll =
    (Math.atan2(leftEye.y - rightEye.y, leftEye.x - rightEye.x) * 180) / Math.PI;

  return {
    pitch,
    yaw,
    roll,
    verticalScore,
    yawScore
  };
}
