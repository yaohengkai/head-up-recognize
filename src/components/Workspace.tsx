import { useEffect, useState, type RefObject } from "react";
import type { FrameSnapshot } from "../lib/detector";
import type { Settings } from "../lib/settings";
import type { CameraError, CameraFacing } from "../hooks/useCamera";
import type { RecordingResult } from "../hooks/useRecorder";
import { formatClock, formatPercent, type SessionSample } from "../lib/metrics";
import { RateGauge } from "./RateGauge";
import { TimelineChart } from "./TimelineChart";
import {
  AlertIcon,
  CameraSnapshotIcon,
  CheckIcon,
  CloseIcon,
  ExpandIcon,
  GaugeIcon,
  MeshIcon,
  RecordIcon,
  SettingsIcon,
  ShieldIcon,
  StopIcon,
  SwitchCameraIcon,
  UsersIcon,
  DownloadIcon,
  SparkIcon
} from "./Icons";

interface WorkspaceProps {
  videoRef: RefObject<HTMLVideoElement | null>;
  canvasRef: RefObject<HTMLCanvasElement | null>;
  camera: {
    active: boolean;
    starting: boolean;
    facing: CameraFacing;
    resolution: string | null;
    error: CameraError | null;
    devices: { deviceId: string; label: string }[];
  };
  settings: Settings;
  live: FrameSnapshot | null;
  sessionActive: boolean;
  startedAt: number | null;
  now: number;
  samples: SessionSample[];
  cumulativeRate: number | null;
  coverage: number;
  delegate: "WASM" | null;
  recording: boolean;
  recordingElapsed: number;
  recordingResult: RecordingResult | null;
  recordingSupported: boolean;
  wakeLockHeld: boolean;
  onOpenSettings: () => void;
  onEndSession: () => void;
  onRestartSession: () => void;
  onRetryCamera: () => void;
  onSwitchCamera: () => void;
  onSnapshot: () => void;
  onToggleRecording: () => void;
  onDownloadRecording: () => void;
  onClearRecording: () => void;
  onCalibrate: () => void;
  onHome: () => void;
  onToggleMesh: () => void;
}

export function Workspace({
  videoRef,
  canvasRef,
  camera,
  settings,
  live,
  sessionActive,
  startedAt,
  now,
  samples,
  cumulativeRate,
  coverage,
  delegate,
  recording,
  recordingElapsed,
  recordingResult,
  recordingSupported,
  wakeLockHeld,
  onOpenSettings,
  onEndSession,
  onRestartSession,
  onRetryCamera,
  onSwitchCamera,
  onSnapshot,
  onToggleRecording,
  onDownloadRecording,
  onClearRecording,
  onCalibrate,
  onHome,
  onToggleMesh
}: WorkspaceProps) {
  const [theater, setTheater] = useState(false);
  const [portraitVideo, setPortraitVideo] = useState(false);
  const elapsed = startedAt ? now - startedAt : 0;
  const mirrored =
    camera.facing === "user" && settings.mirrorFront;
  const rate = live?.smoothedRate ?? live?.rate ?? null;
  const noFaceLongEnough =
    sessionActive && (!live || live.faceCount === 0) && elapsed > 12_000;
  const fpsLow = (live?.fps ?? 0) > 0 && (live?.fps ?? 0) < settings.targetFps * 0.55;
  const atFaceLimit =
    live !== null && live.faceCount >= settings.maxFaces;

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const update = () => {
      setPortraitVideo(video.videoHeight > video.videoWidth && video.videoWidth > 0);
    };
    update();
    video.addEventListener("loadedmetadata", update);
    video.addEventListener("resize", update);
    return () => {
      video.removeEventListener("loadedmetadata", update);
      video.removeEventListener("resize", update);
    };
  }, [videoRef, camera.active]);

  useEffect(() => {
    if (!theater) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setTheater(false);
    };
    document.addEventListener("keydown", onKey);
    document.body.classList.add("theater-open");
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.classList.remove("theater-open");
    };
  }, [theater]);

  return (
    <div className="workspace">
      <header className="app-bar">
        <button type="button" className="app-brand" onClick={onHome} aria-label="返回首页">
          <span className="brand-mark brand-mark-small">
            <svg viewBox="0 0 32 32" aria-hidden="true">
              <path d="M16 22V8M10 14l6-6 6 6" />
              <circle cx="11.5" cy="24" r="1.3" />
              <circle cx="20.5" cy="24" r="1.3" />
              <path d="M12.5 27c2.3 1.8 4.7 1.8 7 0" />
            </svg>
          </span>
          <span className="app-brand-text">
            <strong>抬头率</strong>
            <small>课堂观察台</small>
          </span>
        </button>

        <div
          className={`status-pill ${sessionActive ? "is-live" : "is-ended"}`}
          aria-label={sessionActive ? "课堂观察进行中" : "课堂观察已结束"}
        >
          <span className="status-dot" />
          <span>{sessionActive ? "观测中" : "已结束"}</span>
          <strong>{formatClock(elapsed)}</strong>
        </div>

        <div className="app-actions">
          <span className="tech-chip" title="所有推理在手机本地完成">
            <ShieldIcon width={14} height={14} />
            本机
            {delegate && <i>{delegate}</i>}
          </span>
          {wakeLockHeld && (
            <span className="tech-chip tech-chip-quiet" title="屏幕常亮已开启">
              <CheckIcon width={13} height={13} />
              常亮
            </span>
          )}
          <button
            type="button"
            className={`record-button${recording ? " is-recording" : ""}`}
            onClick={onToggleRecording}
            disabled={!camera.active || (!recording && !recordingSupported)}
            title={
              recordingSupported
                ? recording
                  ? "停止录像"
                  : "开始录像（只录相机画面）"
                : "当前浏览器不支持录像"
            }
          >
            {recording ? <StopIcon width={16} height={16} /> : <RecordIcon width={14} height={14} />}
            <span>{recording ? formatClock(recordingElapsed) : "录像"}</span>
          </button>
          <button
            type="button"
            className="icon-button app-icon"
            onClick={onOpenSettings}
            aria-label="打开识别设置"
          >
            <SettingsIcon />
          </button>
          <button
            type="button"
            className="button button-end"
            onClick={onEndSession}
            disabled={!sessionActive}
          >
            结束观察
          </button>
        </div>
      </header>

      <main className="workspace-main">
        <div className="workspace-columns">
          <section
            className={`stage-card${theater ? " is-theater" : ""}${portraitVideo ? " is-portrait" : ""}`}
          >
            <video
              ref={videoRef}
              className={`stage-video${mirrored ? " is-mirrored" : ""}`}
              playsInline
              muted
              autoPlay
            />
            <canvas ref={canvasRef} className="stage-overlay" />

            <div className="stage-vignette" aria-hidden="true" />

            <div className="stage-top">
              <span className={`live-badge${sessionActive ? " is-live" : ""}`}>
                <span className="live-dot" />
                {sessionActive ? "LIVE" : "PAUSED"}
              </span>
              <div className="stage-meta">
                <span>{camera.facing === "environment" ? "后置相机" : "前置相机"}</span>
                {camera.resolution && <span>{camera.resolution}</span>}
                {live && <span>{live.fps.toFixed(0)} FPS</span>}
                {live && <span>{live.inferenceMs.toFixed(0)} ms</span>}
              </div>
            </div>

            {!camera.active && !camera.error && (
              <div className="stage-placeholder">
                <span className="stage-placeholder-icon">
                  <GaugeIcon width={30} height={30} />
                </span>
                <strong>{camera.starting ? "正在打开相机…" : "相机未开启"}</strong>
                <span>允许相机权限后，画面只在本机分析</span>
              </div>
            )}

            {camera.error && (
              <div className="stage-error">
                <span className="stage-error-icon">
                  <AlertIcon width={24} height={24} />
                </span>
                <strong>{camera.error.title}</strong>
                <p>{camera.error.detail}</p>
                {camera.error.canRetry && (
                  <button type="button" className="button button-primary" onClick={onRetryCamera}>
                    重新开启相机
                  </button>
                )}
              </div>
            )}

            {!sessionActive && !camera.error && !theater && (
              <div className="stage-ended">
                <span className="stage-ended-kicker">Session ended</span>
                <strong>本次观察已结束</strong>
                <span>报告与 CSV 已准备好，可以开始新的一节课</span>
                <button type="button" className="button button-primary" onClick={onRestartSession}>
                  开始新的观察
                </button>
              </div>
            )}

            {noFaceLongEnough && sessionActive && (
              <div className="stage-hint">
                <AlertIcon width={15} height={15} />
                还没有检测到人脸：请调整角度，让同学的面部完整出现在画面中，并避免强烈逆光。
              </div>
            )}

            {atFaceLimit && sessionActive && (
              <div className="stage-hint stage-hint-quiet">
                已达到 {settings.maxFaces} 人头分析上限。
                {settings.maxFaces < 150
                  ? "可在设置中提高上限。"
                  : "当前版本最多分析 150 个人头，画面中超出的人头不计入。"}
              </div>
            )}

            <div className="stage-toolbar">
              <button
                type="button"
                className="stage-tool"
                onClick={onSwitchCamera}
                disabled={!camera.active || camera.starting || recording}
                title="切换前后摄像头"
                aria-label="切换摄像头"
              >
                <SwitchCameraIcon />
              </button>
              <button
                type="button"
                className={`stage-tool${settings.showMesh ? " is-active" : ""}`}
                onClick={onToggleMesh}
                title="显示面部网格"
                aria-label="显示面部网格"
              >
                <MeshIcon />
              </button>
              <button
                type="button"
                className="stage-tool"
                onClick={onSnapshot}
                disabled={!camera.active}
                title="保存当前画面截图"
                aria-label="截图"
              >
                <CameraSnapshotIcon />
              </button>
              <button
                type="button"
                className="stage-tool"
                onClick={() => setTheater((value) => !value)}
                title={theater ? "退出全屏" : "全屏查看"}
                aria-label={theater ? "退出全屏" : "全屏查看"}
              >
                {theater ? <CloseIcon /> : <ExpandIcon />}
              </button>
            </div>

            <div className="stage-caption">
              <span className="stage-caption-item">
                <span className="caption-dot-up" />
                抬头
              </span>
              <span className="stage-caption-item">
                <span className="caption-dot-down" />
                低头
              </span>
              <span className="stage-caption-note">框选区域仅用于本机分析</span>
            </div>
          </section>

          {!theater && (
            <aside className="metrics-panel">
              <div className="panel-card gauge-card">
                <div className="panel-heading">
                  <span>实时抬头率</span>
                  <span className="panel-live">
                    <i className={sessionActive ? "is-on" : ""} />
                    {sessionActive ? "实时" : "暂停"}
                  </span>
                </div>
                <RateGauge value={rate} size={188} />
                <div className="live-counts">
                  <div>
                    <span className="count-label">
                      <UsersIcon width={15} height={15} /> 画面人头
                    </span>
                    <strong>{live?.faceCount ?? 0}</strong>
                  </div>
                  <div>
                    <span className="count-label">
                      <i className="dot-up" /> 抬头
                    </span>
                    <strong className="is-up">{live?.upCount ?? 0}</strong>
                  </div>
                  <div>
                    <span className="count-label">
                      <i className="dot-down" /> 低头
                    </span>
                    <strong className="is-down">{live?.downCount ?? 0}</strong>
                  </div>
                </div>
              </div>

              <div className="panel-card session-card">
                <div className="panel-heading">
                  <span>本次课堂</span>
                  <span className="panel-sub">{formatClock(elapsed)}</span>
                </div>
                <div className="session-grid">
                  <div>
                    <span>累计抬头率</span>
                    <strong>{formatPercent(cumulativeRate)}</strong>
                  </div>
                  <div>
                    <span>人头覆盖率</span>
                    <strong>{formatPercent(coverage)}</strong>
                  </div>
                </div>
                <div className="progress-track">
                  <span
                    style={{ width: `${Math.min(100, (cumulativeRate ?? 0) * 100)}%` }}
                  />
                </div>
                <div className="session-actions">
                  <button
                    type="button"
                    className="button button-primary button-block"
                    onClick={onEndSession}
                    disabled={!sessionActive}
                  >
                    结束并生成报告
                  </button>
                  <button
                    type="button"
                    className="button button-ghost button-block"
                    onClick={onCalibrate}
                    disabled={!live || live.faceCount === 0}
                  >
                    <SparkIcon width={16} height={16} />
                    以当前画面校准
                  </button>
                </div>
                {recordingResult && !recording && (
                  <div className="recording-ready">
                    <div>
                      <strong>录像已就绪</strong>
                      <span>{formatClock(recordingResult.durationMs)}</span>
                    </div>
                    <div className="recording-ready-actions">
                      <button
                        type="button"
                        className="small-button"
                        onClick={onDownloadRecording}
                      >
                        <DownloadIcon width={14} height={14} />
                        下载
                      </button>
                      <button
                        type="button"
                        className="icon-button icon-button-small"
                        onClick={onClearRecording}
                        aria-label="删除录像"
                      >
                        <CloseIcon width={14} height={14} />
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <div className="panel-card tip-card">
                <div className="tip-icon">
                  <ShieldIcon width={18} height={18} />
                </div>
                <div>
                  <strong>拍摄建议</strong>
                  <p>
                    手机尽量固定、镜头与视线齐平，让整间教室 20–120
                    位同学的面部清晰可见。大教室请使用「原生 1920」分析分辨率；逆光会让检测变差。
                  </p>
                </div>
              </div>

              {fpsLow && (
                <div className="panel-card warning-card">
                  <AlertIcon width={17} height={17} />
                  <div>
                    <strong>推理帧率偏低</strong>
                    <p>
                      大教室请保持「原生 1920」，降分辨率会让远处小脸的姿态估算失真；
                      如果人脸较近，可在设置里降低分辨率或帧率来减少发热。
                    </p>
                  </div>
                </div>
              )}
            </aside>
          )}
        </div>

        {!theater && (
          <section className="panel-card chart-card">
            <div className="panel-heading chart-heading">
              <span>
                课堂抬头率走势
                <em>{samples.length > 0 ? `${samples.length} 个采样点` : "等待数据"}</em>
              </span>
              <span className="panel-sub">
                阈值 {settings.threshold > 0 ? "+" : ""}
                {settings.threshold}° · 偏移{" "}
                {settings.pitchOffset > 0 ? "+" : ""}
                {settings.pitchOffset}°
              </span>
            </div>
            <TimelineChart
              samples={samples}
              height={176}
              threshold={settings.threshold}
            />
          </section>
        )}

        <footer className="workspace-footer">
          <span>画面不离开本机 · 模型已缓存</span>
          <span>建议横屏使用，课堂中保持页面在前台</span>
        </footer>
      </main>
    </div>
  );
}
