import { formatPercent } from "../lib/metrics";

interface RateGaugeProps {
  value: number | null;
  size?: number;
  compact?: boolean;
}

function tone(value: number | null): string {
  if (value === null) return "neutral";
  if (value >= 0.7) return "good";
  if (value >= 0.4) return "mid";
  return "low";
}

export function RateGauge({ value, size = 196, compact = false }: RateGaugeProps) {
  const clamped = value === null ? 0 : Math.min(1, Math.max(0, value));
  const radius = 50;
  const circumference = 2 * Math.PI * radius;
  const dash = circumference * clamped;
  const color = tone(value);

  return (
    <div
      className={`rate-gauge is-${color}${compact ? " is-compact" : ""}`}
      style={{ width: size, height: size }}
    >
      <svg viewBox="0 0 120 120" className="gauge-svg" aria-hidden="true">
        <defs>
          <linearGradient id="gauge-good" x1="0" y1="1" x2="1" y2="0">
            <stop offset="0%" stopColor="#93e83f" />
            <stop offset="100%" stopColor="#e2ff7a" />
          </linearGradient>
          <linearGradient id="gauge-mid" x1="0" y1="1" x2="1" y2="0">
            <stop offset="0%" stopColor="#e7b84b" />
            <stop offset="100%" stopColor="#ffe08a" />
          </linearGradient>
          <linearGradient id="gauge-low" x1="0" y1="1" x2="1" y2="0">
            <stop offset="0%" stopColor="#dd7c4c" />
            <stop offset="100%" stopColor="#ffb37d" />
          </linearGradient>
        </defs>
        <circle className="gauge-track" cx="60" cy="60" r={radius} />
        <circle
          className="gauge-value"
          cx="60"
          cy="60"
          r={radius}
          stroke={`url(#gauge-${color === "neutral" ? "good" : color})`}
          strokeDasharray={`${dash} ${circumference}`}
        />
        <circle className="gauge-inner" cx="60" cy="60" r="43" />
      </svg>
      <div className="gauge-content">
        <span className="gauge-caption">抬头率</span>
        <strong className="gauge-number">
          {value === null ? "—" : Math.round(value * 100)}
          <span>{value === null ? "" : "%"}</span>
        </strong>
        <span className="gauge-hint">
          {value === null
            ? "等待人脸进入画面"
            : value >= 0.7
              ? "课堂状态不错"
              : value >= 0.4
                ? "部分同学低头"
                : "抬头人数偏少"}
        </span>
      </div>
      <span className="sr-only">当前抬头率 {formatPercent(value)}</span>
    </div>
  );
}
