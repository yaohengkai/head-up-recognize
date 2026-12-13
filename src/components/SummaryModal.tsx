import { useEffect } from "react";
import { CloseIcon, DownloadIcon, RecordIcon, SparkIcon, ArrowUpIcon } from "./Icons";
import {
  formatDateTime,
  formatDuration,
  formatPercent,
  makeSessionId,
  samplesToCsv,
  downloadText,
  type SessionSummary
} from "../lib/metrics";
import { TimelineChart } from "./TimelineChart";
import type { RecordingResult } from "../hooks/useRecorder";
import { downloadBlob, fileNameTimestamp } from "../lib/format";

interface SummaryModalProps {
  summary: SessionSummary;
  recording: RecordingResult | null;
  onClose: () => void;
  onNewSession: () => void;
  onHome: () => void;
}

function insightFor(rate: number | null): { title: string; body: string } {
  if (rate === null) {
    return {
      title: "这次没有采集到有效人脸",
      body: "请检查相机是否对准同学、光线是否充足，并适当靠近或放大画面后再试。"
    };
  }
  if (rate >= 0.8) {
    return {
      title: "课堂抬头状态很好",
      body: "大部分被识别的同学保持了抬头。可以结合课程节奏，观察后半段是否有明显下降。"
    };
  }
  if (rate >= 0.6) {
    return {
      title: "整体状态平稳，有少量低头",
      body: "多数时间课堂状态正常。建议对照走势图找出抬头率下降的时间段，检查是否与互动、练习或疲劳有关。"
    };
  }
  if (rate >= 0.4) {
    return {
      title: "约一半时间有同学低头",
      body: "可以适当增加提问、抬头互动或短暂停顿。若低头集中在某段时间，可结合课堂录像复盘。"
    };
  }
  return {
    title: "抬头率偏低，值得关注",
    body: "画面中多数同学处于低头状态。建议确认镜头角度与判定阈值是否合适，并结合课堂内容调整互动节奏。"
  };
}

export function SummaryModal({
  summary,
  recording,
  onClose,
  onNewSession,
  onHome
}: SummaryModalProps) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const insight = insightFor(summary.avgRate);
  const rated = summary.samples.filter((sample) => sample.rate !== null && sample.faces > 0);
  const totalRated = rated.length || 1;
  const high = rated.filter((sample) => (sample.rate ?? 0) >= 0.7).length / totalRated;
  const mid = rated.filter(
    (sample) => (sample.rate ?? 0) >= 0.4 && (sample.rate ?? 0) < 0.7
  ).length / totalRated;
  const low = 1 - high - mid;

  const exportCsv = () => {
    downloadText(
      `抬头率-${makeSessionId(summary.startedAt)}.csv`,
      samplesToCsv(summary),
      "text/csv;charset=utf-8"
    );
  };

  return (
    <div className="summary-backdrop">
      <div className="summary-modal" role="dialog" aria-modal="true" aria-label="课堂报告">
        <header className="summary-header">
          <div>
            <span className="sheet-eyebrow">Class Report</span>
            <h2>本次课堂报告</h2>
            <span className="summary-date">
              {formatDateTime(summary.startedAt)} · {formatDuration(summary.durationMs)}
            </span>
          </div>
          <button type="button" className="icon-button" onClick={onClose} aria-label="关闭报告">
            <CloseIcon />
          </button>
        </header>

        <div className="summary-body">
          <section className="summary-hero">
            <div className="summary-score">
              <span>平均抬头率</span>
              <strong>{formatPercent(summary.avgRate, 1)}</strong>
              <div className="summary-score-meta">
                <span>
                  最多 {formatPercent(summary.peakRate)} · 最少{" "}
                  {formatPercent(summary.lowRate)}
                </span>
                <span>（5 秒平滑）</span>
              </div>
            </div>
            <div className="summary-distribution">
              <div className="distribution-bar">
                <span className="dist-high" style={{ width: `${high * 100}%` }} />
                <span className="dist-mid" style={{ width: `${mid * 100}%` }} />
                <span className="dist-low" style={{ width: `${low * 100}%` }} />
              </div>
              <div className="distribution-legend">
                <span>
                  <i className="dist-high" /> 良好 ≥70%{" "}
                  {formatPercent(high)}
                </span>
                <span>
                  <i className="dist-mid" /> 一般 40–70%{" "}
                  {formatPercent(mid)}
                </span>
                <span>
                  <i className="dist-low" /> 偏低 &lt;40% {formatPercent(low)}
                </span>
              </div>
            </div>
          </section>

          <section className="summary-stats">
            <div>
              <span>画面覆盖</span>
              <strong>{formatPercent(summary.coverage)}</strong>
              <small>检测到人头的帧占比</small>
            </div>
            <div>
              <span>累计观察</span>
              <strong>{formatDuration(summary.durationMs)}</strong>
              <small>{summary.frames.toLocaleString()} 次推理</small>
            </div>
            <div>
              <span>平均俯仰</span>
              <strong>
                {summary.avgPitch === null
                  ? "—"
                  : `${summary.avgPitch > 0 ? "+" : ""}${summary.avgPitch.toFixed(0)}°`}
              </strong>
              <small>阈值 {summary.threshold.toFixed(0)}°</small>
            </div>
            <div>
              <span>人头观测</span>
              <strong>{summary.faceObservations.toLocaleString()}</strong>
              <small>逐帧累计</small>
            </div>
          </section>

          <section className="summary-chart">
            <div className="summary-section-title">
              <SparkIcon width={16} height={16} />
              抬头率走势
            </div>
            <TimelineChart
              samples={summary.samples}
              height={176}
              threshold={summary.threshold}
            />
          </section>

          <section className="summary-insight">
            <span className="summary-insight-icon">
              <ArrowUpIcon width={20} height={20} />
            </span>
            <div>
              <strong>{insight.title}</strong>
              <p>{insight.body}</p>
            </div>
          </section>

          {recording && (
            <section className="summary-recording">
              <div className="summary-section-title">
                <RecordIcon width={15} height={15} />
                课堂录像
                <span>{formatDuration(recording.durationMs)}</span>
              </div>
              <video
                src={recording.url}
                controls
                playsInline
                className="recording-preview"
              />
              <button
                type="button"
                className="button button-ghost button-block"
                onClick={() =>
                  downloadBlob(
                    recording.blob,
                    fileNameTimestamp("课堂录像", recording.mimeType.includes("mp4") ? "mp4" : "webm")
                  )
                }
              >
                <DownloadIcon width={17} height={17} />
                下载录像
              </button>
            </section>
          )}

          <p className="summary-caveat">
            报告统计画面中可检测到的人头；完全被遮挡的人头无法计入，不代表教室绝对人数。请结合课堂实际情境理解结果。
          </p>
        </div>

        <footer className="summary-footer">
          <button type="button" className="button button-ghost" onClick={exportCsv}>
            <DownloadIcon width={17} height={17} />
            导出 CSV
          </button>
          <button type="button" className="button button-primary" onClick={onNewSession}>
            开始新的观察
          </button>
          <button type="button" className="summary-home" onClick={onHome}>
            返回首页
          </button>
        </footer>
      </div>
    </div>
  );
}
