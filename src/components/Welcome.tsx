import {
  ArrowRightIcon,
  CheckIcon,
  CameraIcon,
  GaugeIcon,
  ShieldIcon,
  SmartphoneIcon,
  SparkIcon,
  ChartIcon
} from "./Icons";
import type { HistoryEntry } from "../lib/history";
import { formatDateTime, formatPercent } from "../lib/metrics";

interface WelcomeProps {
  onStart: () => void;
  secure: boolean;
  standalone: boolean;
  history: HistoryEntry[];
}

function MockStage() {
  return (
    <div className="mock-stage" aria-hidden="true">
      <div className="mock-stage-glow" />
      <div className="mock-topbar">
        <span className="mock-live">
          <i /> LIVE
        </span>
        <span>阶梯教室 · 后置视角</span>
        <span className="mock-signal">
          <i />
          <i />
          <i />
        </span>
      </div>
      <div className="mock-scene">
        <div className="mock-spotlight" />
        {[
          { x: 12, y: 28, up: true, w: 48, h: 44 },
          { x: 32, y: 18, up: true, w: 42, h: 40 },
          { x: 53, y: 25, up: false, w: 44, h: 40 },
          { x: 74, y: 34, up: true, w: 46, h: 44 },
          { x: 21, y: 61, up: true, w: 40, h: 38 },
          { x: 46, y: 54, up: true, w: 45, h: 42 },
          { x: 70, y: 61, up: false, w: 43, h: 42 }
        ].map((face, index) => (
          <div
            key={index}
            className={`mock-face ${face.up ? "is-up" : "is-down"}`}
            style={{
              left: `${face.x}%`,
              top: `${face.y}%`,
              width: `${face.w}px`,
              height: `${face.h}px`,
              animationDelay: `${index * 0.6}s`
            }}
          >
            <span className="mock-label">
              {face.up ? "抬头" : "低头"}
            </span>
            <span className="mock-head" />
            <span className="mock-shoulders" />
          </div>
        ))}
        <div className="mock-gauge">
          <div className="mock-gauge-label">当前抬头率</div>
          <div className="mock-gauge-value">
            76<span>%</span>
          </div>
          <div className="mock-gauge-meta">
            <span>
              <i className="dot-up" /> 9 人抬头
            </span>
            <span>
              <i className="dot-down" /> 3 人低头
            </span>
          </div>
        </div>
      </div>
      <div className="mock-footer">
        <span>
          <span className="pulse-dot" />
          本机实时识别
        </span>
        <span>12 人 / 3 FPS / 160ms</span>
        <svg viewBox="0 0 120 26" className="mock-spark">
          <path
            d="M1 21c8 0 8-8 16-8s8 5 16 5 8-12 16-12 8 9 16 9 8-6 16-6 8 4 16 4 9-5 17-5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
          />
        </svg>
      </div>
      <div className="mock-chip mock-chip-a">
        <SparkIcon width={14} height={14} />
        模型已缓存
      </div>
      <div className="mock-chip mock-chip-b">
        <ShieldIcon width={14} height={14} />
        画面不上传
      </div>
    </div>
  );
}

export function Welcome({ onStart, secure, standalone, history }: WelcomeProps) {
  const latest = history[0];

  return (
    <div className="welcome">
      <div className="welcome-grid" aria-hidden="true" />
      <div className="welcome-glow" aria-hidden="true" />
      <header className="welcome-nav">
        <div className="brand">
          <span className="brand-mark">
            <svg viewBox="0 0 32 32" aria-hidden="true">
              <path d="M16 22V8M10 14l6-6 6 6" />
              <circle cx="11.5" cy="24" r="1.3" />
              <circle cx="20.5" cy="24" r="1.3" />
              <path d="M12.5 27c2.3 1.8 4.7 1.8 7 0" />
            </svg>
          </span>
          <span>
            <strong>抬头率</strong>
            <small>Head-Up</small>
          </span>
        </div>
        <div className="nav-badges">
          <span className="nav-badge">
            <ShieldIcon width={14} height={14} />
            本机 AI
          </span>
          <span className="nav-badge nav-badge-quiet">iPhone 优先</span>
        </div>
      </header>

      <main className="welcome-main">
        <section className="hero-copy">
          <div className="eyebrow">
            <span className="eyebrow-dot" />
            课堂专注度观察 · 无需安装 App
          </div>
          <h1>
            抬头率，
            <br />
            <span>一眼看见</span>
            <br />
            <span>课堂状态。</span>
          </h1>
          <p className="hero-lead">
            把 iPhone 架在阶梯教室后排，实时看见有多少同学抬头听课。
            视觉模型在你的手机上直接运行，画面不离开设备。
          </p>

          {!secure && (
            <div className="secure-warning">
              <ShieldIcon width={18} height={18} />
              <span>
                当前页面不是 HTTPS。iPhone 会拒绝摄像头权限，请使用 HTTPS
                部署地址打开。
              </span>
            </div>
          )}

          <div className="hero-actions">
            <button
              type="button"
              className="button button-primary button-hero"
              onClick={onStart}
              disabled={!secure}
            >
              <CameraIcon width={21} height={21} />
              开启摄像头
              <ArrowRightIcon width={18} height={18} />
            </button>
            <div className="hero-note">
              <span>
                <CheckIcon width={14} height={14} /> 无需注册
              </span>
              <span>
                <CheckIcon width={14} height={14} /> 完全本地处理
              </span>
              <span>
                <CheckIcon width={14} height={14} /> 首次约 28MB
              </span>
            </div>
          </div>

          {latest && (
            <div className="last-session">
              <span className="last-session-icon">
                <ChartIcon width={18} height={18} />
              </span>
              <div>
                <span className="last-session-label">上次课堂</span>
                <strong>{formatPercent(latest.avgRate)} 平均抬头率</strong>
              </div>
              <span className="last-session-date">
                {formatDateTime(latest.startedAt)}
              </span>
            </div>
          )}
        </section>

        <section className="hero-visual">
          <MockStage />
        </section>
      </main>

      <section className="welcome-steps" aria-label="使用步骤">
        <article className="step-card">
          <span className="step-index">01</span>
          <SmartphoneIcon width={22} height={22} />
          <h3>架好手机</h3>
          <p>横放或竖放在教室后排，让镜头覆盖整间教室 20–120 位同学。使用后置摄像头。</p>
        </article>
        <article className="step-card">
          <span className="step-index">02</span>
          <GaugeIcon width={22} height={22} />
          <h3>允许相机</h3>
          <p>
            首次会下载轻量视觉模型并缓存到手机。之后打开页面，模型直接从本机加载。
          </p>
        </article>
        <article className="step-card">
          <span className="step-index">03</span>
          <SparkIcon width={22} height={22} />
          <h3>开始观察</h3>
          <p>大教室单帧可分析 80–100 张脸，抬头率、人数和走势实时更新；结束后可导出 CSV 与课堂录像。</p>
        </article>
      </section>

      <section className="welcome-bottom">
        <div className="privacy-card">
          <ShieldIcon width={22} height={22} />
          <div>
            <strong>画面与识别结果都不出手机</strong>
            <p>
              相机帧只在浏览器内存中分析，服务器不接收视频、截图或人脸数据。
              模型和推理运行时缓存在本机，断网也能继续使用。使用前请遵守学校的拍摄与数据规定，并提前告知学生。
            </p>
          </div>
        </div>
        <div className="ios-card">
          <SmartphoneIcon width={22} height={22} />
          <div>
            <strong>{standalone ? "已作为 App 运行" : "在 iPhone 上获得最佳体验"}</strong>
            <p>
              {standalone
                ? "从主屏幕图标打开，可获得全屏、常亮和更快的相机启动。"
                : "Safari 打开 HTTPS 地址 → 分享 → 添加到主屏幕，即可像 App 一样使用。"}
            </p>
          </div>
        </div>
      </section>

      <footer className="welcome-footer">
        <span>识别引擎：YuNet + FSA-Net + 人头检测 · AGPL-3.0 / Apache-2.0</span>
        <span>所有推理在设备端完成</span>
      </footer>
    </div>
  );
}
