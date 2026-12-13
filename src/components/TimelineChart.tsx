import { useEffect, useId, useRef, useState } from "react";
import { compressTrend, formatPercent, type SessionSample } from "../lib/metrics";

interface TimelineChartProps {
  samples: SessionSample[];
  height?: number;
  compact?: boolean;
  threshold?: number;
}

function formatAxisTime(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  return `${minutes}:${String(rest).padStart(2, "0")}`;
}

export function TimelineChart({
  samples,
  height = 168,
  compact = false,
  threshold = -12
}: TimelineChartProps) {
  const gradientId = useId().replace(/:/g, "");
  const containerRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  const points = compressTrend(samples, compact ? 50 : 120);

  useEffect(() => {
    const element = containerRef.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const update = () => {
      const next = Math.round(element.getBoundingClientRect().width);
      if (next > 0) setWidth(Math.max(280, next));
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const padding = { top: 14, right: 12, bottom: 24, left: 34 };
  const plotWidth = width - padding.left - padding.right;
  const plotHeight = height - padding.top - padding.bottom;
  const lastSampleTime =
    points.length > 0 ? points[points.length - 1].t : 0;
  const maxTime =
    points.length === 0
      ? 60
      : Math.max(15, Math.ceil((lastSampleTime * 1.15) / 15) * 15);
  const duration = maxTime;
  const x = (t: number) => padding.left + (t / maxTime) * plotWidth;
  const y = (rate: number) => padding.top + (1 - rate) * plotHeight;

  const linePath = points
    .map((point, index) => {
      const command = index === 0 ? "M" : "L";
      return `${command}${x(point.t).toFixed(2)},${y(point.rate).toFixed(2)}`;
    })
    .join(" ");
  const areaPath =
    points.length > 0
      ? `${linePath} L${x(points[points.length - 1].t).toFixed(2)},${(
          padding.top + plotHeight
        ).toFixed(2)} L${x(points[0].t).toFixed(2)},${(
          padding.top + plotHeight
        ).toFixed(2)} Z`
      : "";

  const last = points[points.length - 1];

  return (
    <div className={`timeline-chart${compact ? " is-compact" : ""}`} ref={containerRef}>
      {points.length === 0 ? (
        <div className="chart-empty">
          <span className="chart-empty-line" />
          检测开始后，这里会出现课堂抬头率走势
        </div>
      ) : (
        <svg
          viewBox={`0 0 ${width} ${height}`}
          style={{ height, width: "100%" }}
          role="img"
          aria-label="课堂抬头率走势"
        >
          <defs>
            <linearGradient id={`fill-${gradientId}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#d7ff5f" stopOpacity="0.28" />
              <stop offset="100%" stopColor="#d7ff5f" stopOpacity="0" />
            </linearGradient>
          </defs>
          {[0.25, 0.5, 0.75].map((tick) => (
            <line
              key={tick}
              x1={padding.left}
              x2={width - padding.right}
              y1={y(tick)}
              y2={y(tick)}
              className="chart-grid"
            />
          ))}
          <line
            x1={padding.left}
            x2={width - padding.right}
            y1={y(0)}
            y2={y(0)}
            className="chart-axis"
          />
          <text x={4} y={y(1) + 4} className="chart-label">
            100
          </text>
          <text x={4} y={y(0.5) + 4} className="chart-label">
            50
          </text>
          <text x={8} y={y(0) + 4} className="chart-label">
            0
          </text>
          <path d={areaPath} fill={`url(#fill-${gradientId})`} />
          <path d={linePath} className="chart-line" />
          {last && (
            <>
              <line
                x1={x(last.t)}
                x2={x(last.t)}
                y1={padding.top}
                y2={padding.top + plotHeight}
                className="chart-cursor"
              />
              <circle
                cx={x(last.t)}
                cy={y(last.rate)}
                r="3.6"
                className="chart-dot"
              />
              <g transform={`translate(${Math.min(x(last.t) + 8, width - 90)}, ${Math.max(padding.top, y(last.rate) - 30)})`}>
                <rect width="62" height="23" rx="6" className="chart-tooltip" />
                <text x="31" y="15.5" className="chart-tooltip-text">
                  {formatPercent(last.rate)}
                </text>
              </g>
            </>
          )}
          <text x={padding.left} y={height - 6} className="chart-label">
            0:00
          </text>
          <text
            x={padding.left + plotWidth / 2}
            y={height - 6}
            className="chart-label"
            textAnchor="middle"
          >
            {formatAxisTime(duration / 2)}
          </text>
          <text
            x={width - padding.right}
            y={height - 6}
            className="chart-label"
            textAnchor="end"
          >
            {formatAxisTime(duration)}
          </text>
        </svg>
      )}
      {!compact && (
        <div className="chart-caption">
          <span>
            <i className="chart-swatch" /> 抬头率（每秒）
          </span>
          <span>判定：俯仰角 ≥ {threshold.toFixed(0)}°</span>
        </div>
      )}
    </div>
  );
}
