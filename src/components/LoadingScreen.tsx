import { CheckIcon, AlertIcon, CameraIcon, GaugeIcon, SparkIcon } from "./Icons";
import { bytesToReadable } from "../lib/format";
import type { ModelProgress } from "../lib/modelCache";

export type LoadStepState = "idle" | "loading" | "done" | "error";

export interface LoadingStep {
  id: string;
  label: string;
  state: LoadStepState;
  detail?: string;
}

interface LoadingScreenProps {
  steps: LoadingStep[];
  progress: ModelProgress | null;
  error: { title: string; detail: string } | null;
  onRetry: () => void;
  onHome: () => void;
}

const STEP_ICONS = [CameraIcon, GaugeIcon, SparkIcon];

export function LoadingScreen({
  steps,
  progress,
  error,
  onRetry,
  onHome
}: LoadingScreenProps) {
  return (
    <div className="loading-screen">
      <div className="loading-aurora" aria-hidden="true" />
      <div className="loading-card">
        <div className="loading-brand">
          <span className="brand-mark">
            <svg viewBox="0 0 32 32" aria-hidden="true">
              <path d="M16 22V8M10 14l6-6 6 6" />
              <circle cx="11.5" cy="24" r="1.3" />
              <circle cx="20.5" cy="24" r="1.3" />
              <path d="M12.5 27c2.3 1.8 4.7 1.8 7 0" />
            </svg>
          </span>
          <div>
            <strong>{error ? "准备失败" : "正在准备课堂观察"}</strong>
            <span>
              {error ? "请按提示处理后重试" : "只需首次等待，之后模型从本机缓存加载"}
            </span>
          </div>
        </div>

        {error ? (
          <div className="loading-error">
            <span className="loading-error-icon">
              <AlertIcon width={24} height={24} />
            </span>
            <h2>{error.title}</h2>
            <p>{error.detail}</p>
            <div className="loading-actions">
              <button type="button" className="button button-primary" onClick={onRetry}>
                重新尝试
              </button>
              <button type="button" className="button button-ghost" onClick={onHome}>
                返回首页
              </button>
            </div>
          </div>
        ) : (
          <div className="loading-steps">
            {steps.map((step, index) => {
              const Icon = STEP_ICONS[index] ?? SparkIcon;
              return (
                <div key={step.id} className={`loading-step is-${step.state}`}>
                  <span className="loading-step-icon">
                    {step.state === "done" ? (
                      <CheckIcon width={18} height={18} />
                    ) : (
                      <Icon width={18} height={18} />
                    )}
                  </span>
                  <div className="loading-step-body">
                    <strong>{step.label}</strong>
                    <span>
                      {step.detail ??
                        (step.state === "loading"
                          ? "处理中…"
                          : step.state === "done"
                            ? "已完成"
                            : "等待中")}
                    </span>
                    {step.state === "loading" && (
                      <span className="loading-bar">
                        <span
                          style={{
                            width:
                              step.id === "model" && progress
                                ? `${Math.max(4, progress.ratio * 100)}%`
                                : undefined
                          }}
                          className={step.id === "model" ? "" : "is-indeterminate"}
                        />
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {!error && (
          <div className="loading-meta">
            <span>
              首次需下载约 28MB（人脸/姿态/人头模型 + ONNX Runtime），缓存在本机后不再重复下载。
            </span>
            {progress && (
              <span>
                {progress.fromCache
                  ? `模型已从本机缓存载入 · ${bytesToReadable(progress.loaded)}`
                  : progress.total > 0
                    ? `模型 ${bytesToReadable(progress.loaded)} / ${bytesToReadable(progress.total)}`
                    : `模型 ${bytesToReadable(progress.loaded)}`}
              </span>
            )}
            <button type="button" className="loading-cancel" onClick={onHome}>
              取消并返回首页
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
