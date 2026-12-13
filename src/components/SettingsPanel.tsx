import { useEffect } from "react";
import type { Settings } from "../lib/settings";
import { bytesToReadable } from "../lib/format";
import {
  CloseIcon,
  GaugeIcon,
  ShieldIcon,
  SparkIcon,
  TrashIcon,
  UsersIcon
} from "./Icons";

interface SettingsPanelProps {
  settings: Settings;
  onChange: (patch: Partial<Settings>) => void;
  onClose: () => void;
  modelBytes: number | null;
  delegate: "WASM" | null;
  canCalibrate: boolean;
  onCalibrate: () => void;
  onClearModel: () => void;
  onClearHistory: () => void;
}

interface ToggleProps {
  checked: boolean;
  onChange: (value: boolean) => void;
  label: string;
  description?: string;
}

function Toggle({ checked, onChange, label, description }: ToggleProps) {
  return (
    <label className="toggle-row">
      <span>
        <strong>{label}</strong>
        {description && <small>{description}</small>}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        className={`toggle${checked ? " is-on" : ""}`}
        onClick={() => onChange(!checked)}
      >
        <span />
      </button>
    </label>
  );
}

interface SliderRowProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  display: string;
  onChange: (value: number) => void;
}

function SliderRow({
  label,
  value,
  min,
  max,
  step = 1,
  display,
  onChange
}: SliderRowProps) {
  return (
    <label className="slider-row">
      <span className="slider-head">
        <strong>{label}</strong>
        <em>{display}</em>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
      />
    </label>
  );
}

export function SettingsPanel({
  settings,
  onChange,
  onClose,
  modelBytes,
  delegate,
  canCalibrate,
  onCalibrate,
  onClearModel,
  onClearHistory
}: SettingsPanelProps) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="sheet-backdrop" onMouseDown={onClose}>
      <aside
        className="settings-sheet"
        role="dialog"
        aria-modal="true"
        aria-label="识别设置"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="sheet-header">
          <div>
            <span className="sheet-eyebrow">Detection</span>
            <h2>识别设置</h2>
          </div>
          <button type="button" className="icon-button" onClick={onClose} aria-label="关闭设置">
            <CloseIcon />
          </button>
        </header>

        <div className="sheet-body">
          <section className="settings-section">
            <h3>
              <GaugeIcon width={17} height={17} />
              抬头判定
            </h3>
            <SliderRow
              label="抬头阈值"
              value={settings.threshold}
              min={-40}
              max={20}
              display={`${settings.threshold > 0 ? "+" : ""}${settings.threshold}°`}
              onChange={(threshold) => onChange({ threshold })}
            />
            <p className="settings-help">
              面部俯仰角高于阈值即视为抬头。光线、拍摄高度不同时可先校准基准。
            </p>
            <div className="inline-action">
              <SliderRow
                label="俯仰基准偏移"
                value={settings.pitchOffset}
                min={-30}
                max={30}
                display={`${settings.pitchOffset > 0 ? "+" : ""}${settings.pitchOffset}°`}
                onChange={(pitchOffset) => onChange({ pitchOffset })}
              />
              <button
                type="button"
                className="small-button"
                onClick={onCalibrate}
                disabled={!canCalibrate}
              >
                以当前画面校准
              </button>
            </div>
            <p className="settings-help">
              校准会把画面中同学们当前的俯仰角中位数设为 0°。请等大多数同学自然抬头时点击。
            </p>
          </section>

          <section className="settings-section">
            <h3>
              <UsersIcon width={17} height={17} />
              画面与人数
            </h3>
            <SliderRow
              label="最多分析人头"
              value={settings.maxFaces}
              min={20}
              max={150}
              step={10}
              display={`${settings.maxFaces} 人`}
              onChange={(maxFaces) => onChange({ maxFaces })}
            />
            <SliderRow
              label="最小人脸高度"
              value={settings.minFaceHeight * 100}
              min={0.5}
              max={8}
              step={0.1}
              display={`${(settings.minFaceHeight * 100).toFixed(1)}%`}
              onChange={(value) => onChange({ minFaceHeight: value / 100 })}
            />
            <div className="segmented-row">
              <span>分析帧率</span>
              <div className="segmented">
                {[2, 3, 5, 8].map((fps) => (
                  <button
                    key={fps}
                    type="button"
                    className={settings.targetFps === fps ? "is-active" : ""}
                    onClick={() => onChange({ targetFps: fps })}
                  >
                    {fps}
                  </button>
                ))}
              </div>
            </div>
            <div className="segmented-row">
              <span>分析分辨率</span>
              <div className="segmented">
                {[
                  { value: 1280, label: "流畅" },
                  { value: 1600, label: "均衡" },
                  { value: 1920, label: "原生" }
                ].map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    className={settings.analysisWidth === option.value ? "is-active" : ""}
                    onClick={() => onChange({ analysisWidth: option.value })}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>
            <p className="settings-help">
              大教室建议保留「原生 1920」分辨率：降分辨率会显著降低远处小头的关键点精度，
              让抬头率偏高。帧率保持 2–3 FPS 即可，课堂抬头率变化并不快。
            </p>
          </section>

          <section className="settings-section">
            <h3>
              <SparkIcon width={17} height={17} />
              显示
            </h3>
            <Toggle
              checked={settings.showLabels}
              onChange={(showLabels) => onChange({ showLabels })}
              label="显示抬头 / 低头标签"
            />
            <Toggle
              checked={settings.showMesh}
              onChange={(showMesh) => onChange({ showMesh })}
              label="显示面部关键点"
              description="显示 5 个检测关键点，便于检查侧脸与低头检测"
            />
            <Toggle
              checked={settings.mirrorFront}
              onChange={(mirrorFront) => onChange({ mirrorFront })}
              label="前置摄像头镜像"
            />
          </section>

          <section className="settings-section">
            <h3>
              <ShieldIcon width={17} height={17} />
              本机模型
            </h3>
            <div className="cache-card">
              <div>
                <strong>
                  {modelBytes !== null ? "模型已缓存" : "模型未缓存"}
                  {delegate && (
                    <span className={`delegate-tag is-${delegate.toLowerCase()}`}>
                      {delegate}
                    </span>
                  )}
                </strong>
                <span>
                  {modelBytes !== null
                    ? `YuNet + FSA-Net + 人头检测 · ${bytesToReadable(modelBytes)} + ONNX Runtime · 下次直接载入`
                    : "首次打开时需要下载"}
                </span>
              </div>
              <button type="button" className="small-button" onClick={onClearModel}>
                <TrashIcon width={14} height={14} />
                清除
              </button>
            </div>
            <button type="button" className="text-danger" onClick={onClearHistory}>
              清空课堂历史记录
            </button>
            <p className="settings-help settings-help-quiet">
              网页无法直接调用 iOS 系统视觉框架，因此使用 ONNX Runtime Web（WASM）运行
              YuNet 人脸检测 + FSA-Net 头部姿态模型。模型与推理运行时缓存在本机，断网也能识别，画面不会上传。
            </p>
          </section>
        </div>

        <footer className="sheet-footer">
          <button type="button" className="button button-primary button-block" onClick={onClose}>
            完成
          </button>
        </footer>
      </aside>
    </div>
  );
}
