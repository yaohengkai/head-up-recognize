import { useCallback, useEffect, useRef, useState } from "react";
import { Welcome } from "./components/Welcome";
import { Workspace } from "./components/Workspace";
import { LoadingScreen, type LoadingStep, type LoadStepState } from "./components/LoadingScreen";
import { SettingsPanel } from "./components/SettingsPanel";
import { SummaryModal } from "./components/SummaryModal";
import {
  createVisionEngine,
  DEFAULT_ENGINE_CONFIG,
  HeadPoseEngine,
  type DetectedFace,
  type EngineConfig,
  type FrameSnapshot
} from "./lib/detector";
import {
  describeCameraError,
  useCamera,
  type CameraFacing
} from "./hooks/useCamera";
import { useRecorder } from "./hooks/useRecorder";
import { useWakeLock } from "./hooks/useWakeLock";
import { prepareVisionModels, clearModelCache, type ModelProgress } from "./lib/modelCache";
import { loadSettings, saveSettings, type Settings } from "./lib/settings";
import {
  SessionTracker,
  type SessionSample,
  type SessionSummary
} from "./lib/metrics";
import { addHistoryEntry, loadHistory, type HistoryEntry } from "./lib/history";
import { removeKey, STORAGE_KEYS } from "./lib/storage";
import { bytesToReadable, downloadBlob, fileNameTimestamp, isStandalone } from "./lib/format";
import { median } from "./lib/headPose";

interface InitError {
  title: string;
  detail: string;
}

function buildEngineConfig(settings: Settings, facing: CameraFacing): EngineConfig {
  return {
    ...DEFAULT_ENGINE_CONFIG,
    threshold: settings.threshold,
    pitchOffset: settings.pitchOffset,
    maxFaces: settings.maxFaces,
    targetFps: settings.targetFps,
    analysisWidth: settings.analysisWidth,
    minFaceHeight: settings.minFaceHeight,
    showMesh: settings.showMesh,
    showLabels: settings.showLabels,
    mirrored: facing === "user" && settings.mirrorFront
  };
}

function releaseCreated(
  created: Awaited<ReturnType<typeof createVisionEngine>> | null
): void {
  if (!created) return;
  void created.detector.release();
  void created.pose?.release();
  void created.heads?.release();
}

function initialSteps(): LoadingStep[] {
  return [
    { id: "camera", label: "打开摄像头", state: "idle" },
    { id: "model", label: "载入检测 + 姿态 + 人头模型", state: "idle" },
    { id: "engine", label: "启动本机推理", state: "idle" }
  ];
}

export default function App() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const camera = useCamera(videoRef);
  const recorder = useRecorder();
  const [entered, setEntered] = useState(false);
  const [initializing, setInitializing] = useState(false);
  const [initError, setInitError] = useState<InitError | null>(null);
  const [steps, setSteps] = useState<LoadingStep[]>(initialSteps);
  const [modelProgress, setModelProgress] = useState<ModelProgress | null>(null);
  const [modelBytes, setModelBytes] = useState<number | null>(null);
  const [delegate, setDelegate] = useState<"WASM" | null>(null);
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [live, setLive] = useState<FrameSnapshot | null>(null);
  const [sessionActive, setSessionActive] = useState(false);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [samples, setSamples] = useState<SessionSample[]>([]);
  const [cumulativeRate, setCumulativeRate] = useState<number | null>(null);
  const [coverage, setCoverage] = useState(0);
  const [summary, setSummary] = useState<SessionSummary | null>(null);
  const [history, setHistory] = useState<HistoryEntry[]>(loadHistory);
  const [toast, setToast] = useState<string | null>(null);

  const engineRef = useRef<HeadPoseEngine | null>(null);
  const trackerRef = useRef<SessionTracker | null>(null);
  const activeRef = useRef(false);
  const settingsRef = useRef(settings);
  const liveRef = useRef<FrameSnapshot | null>(null);
  const initializingRef = useRef(false);
  const initRunRef = useRef(0);
  const lastUiRef = useRef(0);
  const lastTrendRef = useRef(0);
  const toastTimerRef = useRef(0);

  const showToast = useCallback((message: string) => {
    setToast(message);
    window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3400);
  }, []);

  const patchStep = useCallback(
    (id: string, state: LoadStepState, detail?: string) => {
      setSteps((previous) =>
        previous.map((step) =>
          step.id === id ? { ...step, state, detail } : step
        )
      );
    },
    []
  );

  const handleFrame = useCallback((snapshot: FrameSnapshot) => {
    liveRef.current = snapshot;
    if (!activeRef.current) return;
    const tracker = trackerRef.current;
    if (!tracker) return;

    tracker.add(
      {
        faces: snapshot.faceCount,
        up: snapshot.upCount,
        rate: snapshot.rate,
        avgPitch: snapshot.avgPitch
      },
      snapshot.timestamp
    );

    const wallClock = Date.now();
    if (wallClock - lastUiRef.current > 220) {
      lastUiRef.current = wallClock;
      setLive(snapshot);
      setNow(wallClock);
      setCumulativeRate(tracker.liveRate);
      setCoverage(tracker.coverage);
    }

    if (wallClock - lastTrendRef.current > 2000) {
      lastTrendRef.current = wallClock;
      setSamples(tracker.getSamples().slice());
    }
  }, []);

  const startSession = useCallback(
    (engine: HeadPoseEngine, facing: CameraFacing) => {
      const started = Date.now();
      trackerRef.current = new SessionTracker(started, settingsRef.current.threshold);
      activeRef.current = true;
      lastUiRef.current = 0;
      lastTrendRef.current = 0;
      setStartedAt(started);
      setNow(started);
      setSamples([]);
      setCumulativeRate(null);
      setCoverage(0);
      setLive(null);
      setSessionActive(true);
      setSummary(null);
      engine.updateConfig(buildEngineConfig(settingsRef.current, facing));
      engine.start();
    },
    []
  );

  const initialize = useCallback(async () => {
    if (initializingRef.current) return;
    initializingRef.current = true;
    const runId = ++initRunRef.current;
    const isCurrent = () => initRunRef.current === runId;
    setInitializing(true);
    setInitError(null);
    setModelProgress(null);
    setSteps(initialSteps());
    setSummary(null);
    setSessionActive(false);
    activeRef.current = false;
    if (import.meta.env.PROD && "serviceWorker" in navigator) {
      // Wait briefly for the app-shell worker so model/wasm downloads go
      // through its runtime cache and offline works after the first run.
      await Promise.race([
        navigator.serviceWorker.ready.catch(() => undefined),
        new Promise((resolve) => window.setTimeout(resolve, 3000))
      ]);
      if (!isCurrent()) return;
    }
    engineRef.current?.close();
    engineRef.current = null;
    trackerRef.current = null;

    let created: Awaited<ReturnType<typeof createVisionEngine>> | null = null;
    const facing = settingsRef.current.cameraFacing;

    try {
      patchStep("camera", "loading", "等待相机权限");
      patchStep("model", "loading", "正在读取本机模型");

      const modelTask = (async () => {
        const models = await prepareVisionModels((progress: ModelProgress) => {
          if (!isCurrent()) return;
          setModelProgress(progress);
          patchStep(
            "model",
            "loading",
            progress.fromCache
              ? `已从本机缓存读取：${progress.label}`
              : progress.total > 0
                ? `下载${progress.label} ${bytesToReadable(progress.loaded)} / ${bytesToReadable(progress.total)}`
                : `正在下载${progress.label}`
          );
        });
        if (!isCurrent()) return null;
        setModelBytes(models.bytes);
        patchStep(
          "model",
          "done",
          `${models.fromCache ? "已从本机缓存载入" : "已下载并缓存"} ${bytesToReadable(models.bytes)}`
        );
        patchStep("engine", "loading", "加载 ONNX Runtime WASM（首次约 14MB）");
        const result = await createVisionEngine({
          detectorModel: models.detector,
          poseModel: models.pose,
          headModel: models.head
        });
        if (!isCurrent()) {
          releaseCreated(result);
          return null;
        }
        setDelegate(result.delegate);
        patchStep("engine", "done", `${result.delegate} 推理已就绪`);
        return result;
      })();

      // Ensure a later model failure is always observed even if the camera
      // permission prompt is what fails first.
      void modelTask.catch(() => undefined);

      let stream: MediaStream;
      try {
        stream = await camera.start({ facing });
      } catch (cameraFailure) {
        void modelTask
          .then((result) => releaseCreated(result))
          .catch(() => undefined);
        throw cameraFailure;
      }
      if (!isCurrent()) {
        stream.getTracks().forEach((track) => track.stop());
        void modelTask
          .then((result) => releaseCreated(result))
          .catch(() => undefined);
        return;
      }
      const trackSettings = stream.getVideoTracks()[0]?.getSettings();
      patchStep(
        "camera",
        "done",
        trackSettings?.width && trackSettings?.height
          ? `相机已就绪 ${trackSettings.width}×${trackSettings.height}`
          : "相机已就绪"
      );

      created = await modelTask;
      if (!created || !isCurrent()) {
        releaseCreated(created);
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      const video = videoRef.current;
      const overlay = canvasRef.current;
      if (!video || !overlay) {
        throw new Error("页面视频组件尚未挂载");
      }
      if (!stream.active) {
        throw new DOMException("相机连接已断开", "NotReadableError");
      }

      const engine = new HeadPoseEngine(
        video,
        overlay,
        created.detector,
        created.pose,
        created.heads,
        buildEngineConfig(settingsRef.current, facing),
        {
          onFrame: handleFrame,
          onError: (error) => showToast(`实时识别出错：${error.message}`)
        }
      );
      engineRef.current = engine;
      created = null;
      startSession(engine, facing);
      setInitializing(false);
    } catch (error) {
      if (!isCurrent()) {
        releaseCreated(created);
        return;
      }
      releaseCreated(created);
      const cameraError =
        error instanceof DOMException ? describeCameraError(error) : null;
      if (cameraError) {
        setInitError({ title: cameraError.title, detail: cameraError.detail });
      } else if (
        error instanceof Error &&
        (error.message.includes("模型") ||
          error.message.includes("推理") ||
          error.message.includes("WebAssembly") ||
          error.message.includes("wasm"))
      ) {
        setInitError({
          title: "视觉模型加载失败",
          detail:
            "首次运行需要下载约 28MB 的检测/姿态/人头模型与 ONNX Runtime。请确认网络连接后重试；如果反复失败，请检查浏览器是否禁用了 WebAssembly。"
        });
      } else {
        setInitError({
          title: "无法启动课堂观察",
          detail: error instanceof Error ? error.message : "发生未知错误，请重试。"
        });
      }
      setInitializing(false);
    } finally {
      if (isCurrent()) initializingRef.current = false;
    }
  }, [camera.start, handleFrame, patchStep, showToast, startSession]);

  const begin = useCallback(() => {
    if (!window.isSecureContext) {
      showToast("iPhone 只允许 HTTPS 页面访问相机，请使用 HTTPS 地址打开");
      return;
    }
    setInitError(null);
    setEntered(true);
  }, [showToast]);

  useEffect(() => {
    if (!entered) return;
    void initialize();
  }, [entered, initialize]);

  useEffect(() => {
    settingsRef.current = settings;
    saveSettings(settings);
    trackerRef.current?.setThreshold(settings.threshold);
    engineRef.current?.updateConfig(buildEngineConfig(settings, camera.facing));
  }, [settings, camera.facing]);

  useEffect(() => {
    if (!sessionActive) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [sessionActive]);

  const modalOpen = settingsOpen || summary !== null || initializing || initError !== null;
  useEffect(() => {
    document.body.classList.toggle("modal-open", modalOpen);
    return () => document.body.classList.remove("modal-open");
  }, [modalOpen]);

  useEffect(() => {
    const onVisibility = () => {
      if (document.hidden || !entered) return;
      const video = videoRef.current;
      if (video && camera.active) void video.play().catch(() => undefined);
      if (activeRef.current) {
        engineRef.current?.stop();
        engineRef.current?.start();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [camera.active, entered]);

  useEffect(() => {
    return () => {
      window.clearTimeout(toastTimerRef.current);
      engineRef.current?.close();
      camera.stop();
    };
    // Camera helpers are stable for the lifetime of the page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const updateSettings = useCallback((patch: Partial<Settings>) => {
    const next = { ...settingsRef.current, ...patch };
    settingsRef.current = next;
    setSettings(next);
  }, []);

  const endSession = useCallback(async () => {
    if (!activeRef.current) return;
    activeRef.current = false;
    engineRef.current?.stop();
    setSessionActive(false);

    if (recorder.recording) {
      try {
        await recorder.stop();
      } catch {
        // A failed recording should not block the report.
      }
    }

    const tracker = trackerRef.current;
    const overlay = canvasRef.current;
    const overlayContext = overlay?.getContext("2d");
    if (overlay && overlayContext) {
      overlayContext.clearRect(0, 0, overlay.width, overlay.height);
    }
    camera.stop();
    if (!tracker) return;
    const nextSummary = tracker.summarize();
    setSamples(tracker.getSamples().slice());
    setLive(null);
    setSummary(nextSummary);
    const nextHistory = addHistoryEntry(nextSummary);
    setHistory(nextHistory);
  }, [camera.stop, recorder]);

  const newSession = useCallback(async () => {
    if (initializingRef.current) return;
    setSummary(null);
    recorder.clear();
    const engine = engineRef.current;
    if (!engine) {
      void initialize();
      return;
    }

    initializingRef.current = true;
    const runId = ++initRunRef.current;
    const isCurrent = () => initRunRef.current === runId;
    setInitializing(true);
    setInitError(null);
    setModelProgress(null);
    const facing = camera.facing;
    setSteps([
      { id: "camera", label: "打开摄像头", state: "loading", detail: "等待相机权限" },
      {
        id: "model",
        label: "载入检测 + 姿态 + 人头模型",
        state: "done",
        detail: modelBytes ? `本机缓存 ${bytesToReadable(modelBytes)}` : "已载入"
      },
      {
        id: "engine",
        label: "启动本机推理",
        state: "done",
        detail: delegate ? `${delegate} 推理已就绪` : "已就绪"
      }
    ]);
    try {
      await camera.start({ facing });
      if (!isCurrent()) {
        camera.stop();
        return;
      }
      patchStep("camera", "done", camera.resolution ? `相机已就绪 ${camera.resolution}` : "相机已就绪");
      startSession(engine, facing);
      setInitializing(false);
    } catch (error) {
      if (!isCurrent()) return;
      const cameraError = describeCameraError(error);
      setInitError({ title: cameraError.title, detail: cameraError.detail });
      patchStep("camera", "error", "相机启动失败");
      setInitializing(false);
    } finally {
      if (isCurrent()) initializingRef.current = false;
    }
  }, [
    camera.facing,
    camera.resolution,
    camera.start,
    delegate,
    initialize,
    modelBytes,
    patchStep,
    recorder,
    startSession
  ]);

  const goHome = useCallback(async () => {
    initRunRef.current += 1;
    initializingRef.current = false;
    activeRef.current = false;
    engineRef.current?.stop();
    if (recorder.recording) {
      await recorder.stop().catch(() => null);
    }
    camera.stop();
    setEntered(false);
    setInitializing(false);
    setInitError(null);
    setSettingsOpen(false);
    setSummary(null);
    setSessionActive(false);
    setLive(null);
    setSamples([]);
    setStartedAt(null);
    recorder.clear();
  }, [camera.stop, recorder]);

  const retryInitialization = useCallback(() => {
    setInitError(null);
    void initialize();
  }, [initialize]);

  const retryCamera = useCallback(async () => {
    try {
      await camera.start({ facing: camera.facing });
      if (activeRef.current) {
        engineRef.current?.stop();
        engineRef.current?.start();
      }
      showToast("相机已重新连接");
    } catch {
      // The camera hook exposes a detailed error in the stage overlay.
    }
  }, [camera, showToast]);

  const switchCamera = useCallback(async () => {
    if (recorder.recording) {
      showToast("请先停止录像，再切换摄像头");
      return;
    }
    const next: CameraFacing = camera.facing === "environment" ? "user" : "environment";
    try {
      await camera.start({ facing: next });
      if (activeRef.current) {
        engineRef.current?.stop();
        engineRef.current?.start();
      }
      updateSettings({ cameraFacing: next });
      showToast(next === "environment" ? "已切换到后置摄像头" : "已切换到前置摄像头");
    } catch {
      // The stage overlay shows the permission/availability error.
    }
  }, [camera, recorder.recording, showToast, updateSettings]);

  const toggleRecording = useCallback(async () => {
    if (recorder.recording) {
      const result = await recorder.stop();
      showToast(result ? "录像已保存，可在右侧下载" : "录像未能保存");
      return;
    }
    if (!camera.active) {
      showToast("相机未开启，无法录像");
      return;
    }
    if (!recorder.start(camera.stream)) {
      showToast("当前浏览器不支持录像，可改用截图保存画面");
    }
  }, [camera.active, camera.stream, recorder, showToast]);

  const snapshot = useCallback(() => {
    const video = videoRef.current;
    if (!video || video.videoWidth < 2) {
      showToast("画面尚未就绪");
      return;
    }
    const surface = document.createElement("canvas");
    surface.width = video.videoWidth;
    surface.height = video.videoHeight;
    const context = surface.getContext("2d");
    if (!context) return;
    context.drawImage(video, 0, 0, surface.width, surface.height);
    surface.toBlob(
      (blob) => {
        if (!blob) {
          showToast("截图失败，请重试");
          return;
        }
        downloadBlob(blob, fileNameTimestamp("课堂画面", "jpg"));
        showToast("截图已保存");
      },
      "image/jpeg",
      0.92
    );
  }, [showToast]);

  const downloadRecording = useCallback(() => {
    const result = recorder.result;
    if (!result) return;
    const extension = result.mimeType.includes("mp4") ? "mp4" : "webm";
    downloadBlob(result.blob, fileNameTimestamp("课堂录像", extension));
  }, [recorder.result]);

  const calibrate = useCallback(() => {
    const faces: DetectedFace[] =
      engineRef.current?.currentFaces ?? liveRef.current?.faces ?? [];
    const center = median(faces.map((face) => face.pitch));
    if (center === null) {
      showToast("当前画面没有人脸，无法校准");
      return;
    }
    const offset = Math.round(
      Math.min(30, Math.max(-30, -center))
    );
    updateSettings({ pitchOffset: offset });
    showToast(
      `基准已校准：${offset > 0 ? "+" : ""}${offset}°（当前画面中位数设为 0°）`
    );
  }, [showToast, updateSettings]);

  const clearModel = useCallback(async () => {
    if (
      !window.confirm(
        "清除本机模型缓存？下次打开页面时需要重新下载模型与推理运行时。"
      )
    ) {
      return;
    }
    await clearModelCache();
    setModelBytes(null);
    showToast("模型缓存已清除，下次打开需要重新下载");
  }, [showToast]);

  const clearHistory = useCallback(() => {
    if (!window.confirm("清空所有课堂历史记录？此操作不可撤销。")) return;
    removeKey(STORAGE_KEYS.history);
    setHistory([]);
    showToast("课堂历史已清空");
  }, [showToast]);

  const requestHome = useCallback(() => {
    if (
      activeRef.current &&
      !window.confirm(
        "当前课堂还在观察中。返回首页会结束本次观察并丢失尚未生成的报告，确定返回？"
      )
    ) {
      return;
    }
    void goHome();
  }, [goHome]);

  const wakeLock = useWakeLock(sessionActive && entered);
  const secure = typeof window !== "undefined" && window.isSecureContext;

  return (
    <>
      {!entered && (
        <Welcome
          onStart={begin}
          secure={secure}
          standalone={isStandalone()}
          history={history}
        />
      )}

      {entered && (
        <Workspace
          videoRef={videoRef}
          canvasRef={canvasRef}
          camera={{
            active: camera.active,
            starting: camera.starting,
            facing: camera.facing,
            resolution: camera.resolution,
            error: camera.error,
            devices: camera.devices
          }}
          settings={settings}
          live={live}
          sessionActive={sessionActive}
          startedAt={startedAt}
          now={now}
          samples={samples}
          cumulativeRate={cumulativeRate}
          coverage={coverage}
          delegate={delegate}
          recording={recorder.recording}
          recordingElapsed={recorder.elapsedMs}
          recordingResult={recorder.result}
          recordingSupported={recorder.supported}
          wakeLockHeld={wakeLock.held}
          onOpenSettings={() => setSettingsOpen(true)}
          onEndSession={() => void endSession()}
          onRestartSession={() => void newSession()}
          onRetryCamera={() => void retryCamera()}
          onSwitchCamera={() => void switchCamera()}
          onSnapshot={snapshot}
          onToggleRecording={() => void toggleRecording()}
          onDownloadRecording={downloadRecording}
          onClearRecording={recorder.clear}
          onCalibrate={calibrate}
          onHome={requestHome}
          onToggleMesh={() => updateSettings({ showMesh: !settings.showMesh })}
        />
      )}

      {entered && (initializing || initError) && (
        <LoadingScreen
          steps={steps}
          progress={modelProgress}
          error={initError}
          onRetry={retryInitialization}
          onHome={() => void goHome()}
        />
      )}

      {settingsOpen && (
        <SettingsPanel
          settings={settings}
          onChange={updateSettings}
          onClose={() => setSettingsOpen(false)}
          modelBytes={modelBytes}
          delegate={delegate}
          canCalibrate={(live?.faceCount ?? 0) > 0}
          onCalibrate={calibrate}
          onClearModel={() => void clearModel()}
          onClearHistory={clearHistory}
        />
      )}

      {summary && (
        <SummaryModal
          summary={summary}
          recording={recorder.result}
          onClose={() => setSummary(null)}
          onNewSession={() => void newSession()}
          onHome={() => void goHome()}
        />
      )}

      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </>
  );
}

