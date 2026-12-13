import { loadJson, saveJson, STORAGE_KEYS } from "./storage";

export interface Settings {
  threshold: number;
  pitchOffset: number;
  maxFaces: number;
  targetFps: number;
  analysisWidth: number;
  minFaceHeight: number;
  showMesh: boolean;
  showLabels: boolean;
  mirrorFront: boolean;
  cameraFacing: "environment" | "user";
}

export const DEFAULT_SETTINGS: Settings = {
  threshold: -12,
  pitchOffset: 0,
  maxFaces: 120,
  targetFps: 3,
  analysisWidth: 1920,
  minFaceHeight: 0.012,
  showMesh: false,
  showLabels: true,
  mirrorFront: true,
  cameraFacing: "environment"
};

function clamp(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

export function loadSettings(): Settings {
  const raw = loadJson<Settings>(STORAGE_KEYS.settings, DEFAULT_SETTINGS);
  return {
    ...DEFAULT_SETTINGS,
    ...raw,
    threshold: clamp(raw.threshold, -40, 20, DEFAULT_SETTINGS.threshold),
    pitchOffset: clamp(raw.pitchOffset, -30, 30, DEFAULT_SETTINGS.pitchOffset),
    maxFaces: Math.round(clamp(raw.maxFaces, 4, 150, DEFAULT_SETTINGS.maxFaces)),
    targetFps: Math.round(clamp(raw.targetFps, 1, 10, DEFAULT_SETTINGS.targetFps)),
    analysisWidth: Math.round(
      clamp(raw.analysisWidth, 640, 1920, DEFAULT_SETTINGS.analysisWidth)
    ),
    minFaceHeight: clamp(
      raw.minFaceHeight,
      0.005,
      0.08,
      DEFAULT_SETTINGS.minFaceHeight
    ),
    showMesh: Boolean(raw.showMesh),
    showLabels: Boolean(raw.showLabels),
    mirrorFront: Boolean(raw.mirrorFront),
    cameraFacing: raw.cameraFacing === "user" ? "user" : "environment"
  };
}

export function saveSettings(settings: Settings): void {
  saveJson(STORAGE_KEYS.settings, settings);
}
