import type { DetectedFace, FrameSnapshot } from "./detector";

export interface OverlayConfig {
  mirrored: boolean;
  showMesh: boolean;
  showLabels: boolean;
}

const UP_COLOR = "215, 255, 95";
const DOWN_COLOR = "255, 177, 92";

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number
): void {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

function colorFor(up: boolean, alpha: number): string {
  return `rgba(${up ? UP_COLOR : DOWN_COLOR}, ${alpha})`;
}

export function drawOverlay(
  canvas: HTMLCanvasElement,
  snapshot: FrameSnapshot,
  config: OverlayConfig
): void {
  const cssWidth = canvas.clientWidth;
  const cssHeight = canvas.clientHeight;
  if (cssWidth < 2 || cssHeight < 2) return;

  const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
  const targetWidth = Math.round(cssWidth * dpr);
  const targetHeight = Math.round(cssHeight * dpr);
  if (canvas.width !== targetWidth || canvas.height !== targetHeight) {
    canvas.width = targetWidth;
    canvas.height = targetHeight;
  }

  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssWidth, cssHeight);
  if (snapshot.videoWidth <= 0 || snapshot.videoHeight <= 0) return;

  const scale = Math.max(
    cssWidth / snapshot.videoWidth,
    cssHeight / snapshot.videoHeight
  );
  const offsetX = (cssWidth - snapshot.videoWidth * scale) / 2;
  const offsetY = (cssHeight - snapshot.videoHeight * scale) / 2;

  const mapX = (nx: number) => {
    const x = offsetX + nx * snapshot.videoWidth * scale;
    return config.mirrored ? cssWidth - x : x;
  };
  const mapY = (ny: number) => offsetY + ny * snapshot.videoHeight * scale;

  ctx.lineJoin = "round";
  ctx.lineCap = "round";

  for (const face of snapshot.faces) {
    if (
      !Number.isFinite(face.x) ||
      !Number.isFinite(face.y) ||
      !Number.isFinite(face.width) ||
      !Number.isFinite(face.height)
    ) {
      continue;
    }
    const showLabel =
      config.showLabels &&
      (snapshot.faceCount <= 24 || face.height >= 0.07);
    drawFace(ctx, face, mapX, mapY, scale, config, cssWidth, showLabel);
  }
}

function drawFace(
  ctx: CanvasRenderingContext2D,
  face: DetectedFace,
  mapX: (nx: number) => number,
  mapY: (ny: number) => number,
  scale: number,
  config: OverlayConfig,
  cssWidth: number,
  showLabel: boolean
): void {
  const x1 = mapX(face.x);
  const x2 = mapX(face.x + face.width);
  const left = Math.min(x1, x2);
  const width = Math.abs(x2 - x1);
  const top = mapY(face.y);
  const bottom = mapY(face.y + face.height);
  const height = Math.abs(bottom - top);
  const color = colorFor(face.up, 1);

  // A soft outer glow keeps small faces legible against busy classrooms.
  ctx.save();
  ctx.shadowColor = colorFor(face.up, 0.55);
  ctx.shadowBlur = 10;
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.8;
  roundRect(ctx, left, top, width, height, 9);
  ctx.stroke();
  ctx.restore();

  ctx.fillStyle = colorFor(face.up, 0.09);
  roundRect(ctx, left, top, width, height, 9);
  ctx.fill();

  if (config.showMesh && face.keypoints) {
    const dot = Math.max(1.4, Math.min(2.8, scale * 0.0022));
    for (const point of face.keypoints) {
      ctx.beginPath();
      ctx.arc(mapX(point.x), mapY(point.y), dot, 0, Math.PI * 2);
      ctx.fillStyle = colorFor(face.up, 0.86);
      ctx.fill();
    }
  }

  if (showLabel) {
    const label = !face.faceVisible
      ? "人头 · 未见正脸"
      : face.up
        ? `抬头 ${face.adjustedPitch >= 0 ? "+" : ""}${Math.round(face.adjustedPitch)}°`
        : `低头 ${face.adjustedPitch >= 0 ? "+" : ""}${Math.round(face.adjustedPitch)}°`;
    const fontSize = Math.max(10, Math.min(13, width * 0.14));
    ctx.font = `600 ${fontSize}px "SF Pro Text", ui-sans-serif, system-ui, sans-serif`;
    const paddingX = 7;
    const labelHeight = fontSize + 8;
    const labelWidth = ctx.measureText(label).width + paddingX * 2;
    const labelY = Math.max(2, top - labelHeight - 4);
    const labelX = Math.max(3, Math.min(left, cssWidth - labelWidth - 3));
    ctx.fillStyle = "rgba(8, 12, 8, 0.86)";
    roundRect(ctx, labelX, labelY, labelWidth, labelHeight, 7);
    ctx.fill();
    ctx.strokeStyle = colorFor(face.up, 0.55);
    ctx.lineWidth = 1;
    roundRect(ctx, labelX, labelY, labelWidth, labelHeight, 7);
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.textBaseline = "middle";
    ctx.fillText(label, labelX + paddingX, labelY + labelHeight / 2 + 0.5);
  }
}
