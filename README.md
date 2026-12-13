# 抬头率 · Head-Up

在 iPhone 浏览器里打开，用摄像头实时观察阶梯教室的抬头率。视觉推理全部在手机本地完成，画面不上传；首次加载约 28MB 的模型与推理运行时，之后从本机缓存直接启动。

> **系统要求**：iOS 16.4+ / iPadOS 16.4+ 的 Safari（`requestVideoFrameCallback`、Service Worker、IndexedDB、WebAssembly SIMD），桌面版 Safari / Chrome 也可用于调试。
>
> **隐私提示**：这是一个教学观察工具，不是考勤或监控系统。拍摄前请遵守学校的拍摄与数据规定，并提前告知学生。所有画面帧只在浏览器内存中处理，但请仍然尊重课堂参与者的知情权。

## 能做什么

- **先找人头，再判断抬头**：YOLOv8n 人头检测器在 640 输入下先找出画面中的所有人头；YuNet 再找可见正脸，FSA-Net 估计头部俯仰。没有可见正脸的人头按“低头/未露脸”计入分母。
- **百人教室召回**：在提供的 1080p、100+ 人教室视频中，单帧稳定检测约 **80–100 个人头**；旧版仅有人脸检测时只有个位数。
- **实时抬头率**：画面中「抬头人头 / 检测人头」，并给出累计值与课堂走势。
- **本机推理**：ONNX Runtime Web（WASM）运行三个小模型，不使用云端 API；模型保存在 IndexedDB，推理运行时保存在 Service Worker 缓存，断网后再次打开仍可使用。
- **课堂录像 / 截图**：可录制原始相机画面（不含识别框），结束后在报告中下载；也可保存单帧截图。
- **课堂报告**：平均 / 最高 / 最低抬头率、人头覆盖、平均俯仰、趋势图、CSV 导出。
- **iPhone 优化**：PWA、添加到主屏幕、前置 / 后置相机切换、屏幕常亮、安全区与移动端布局。
- **现场校准**：让画面中的同学自然抬头，一点校准即可把当前俯仰中位数设为 0°，适应机位高度。

![课堂观察台](docs/screenshots/workspace-desktop.png)

## 快速开始（Mac 本地）

```bash
npm install
npm run dev
# 打开 http://localhost:5173
```

`localhost` 在 Mac 上被视为安全上下文，可以直接调用摄像头。**iPhone 用局域网 HTTP 地址打开时不能调用相机**，必须使用 HTTPS。

```bash
npm run build
npm run preview   # http://localhost:4173
npm test          # 15 项单元测试
npm run check     # TypeScript 类型检查
```

## 部署到 Netlify

仓库已包含 [`netlify.toml`](netlify.toml)：

- Build command：`npm run build`
- Publish directory：`dist`
- Node：22

在 Netlify 里选择 **Add new site → Import an existing project**，连接仓库即可。Netlify 会自动启用 HTTPS、缓存策略、SPA 回退，以及 `.wasm` / `.mjs` 的 MIME 类型。

```bash
npm i -g netlify-cli
netlify login
npm run build
netlify deploy --prod --dir=dist
```

[![Deploy to Netlify](https://www.netlify.com/img/deploy/button.svg)](https://app.netlify.com/start/deploy?repository=https://github.com/yaohengkai/head-up-recognize)

### 在 iPhone 上使用

1. Safari 打开 HTTPS 地址。
2. 点击「开启摄像头」，允许相机权限。
3. 建议「分享 → 添加到主屏幕」，之后从主屏幕全屏打开。
4. 横放手机、固定机位，让整间教室进入画面；后置摄像头画质更好。
5. 首次加载会下载三个模型 + ONNX Runtime（约 28MB）。再次打开从本机缓存读取。

## 识别原理

```
相机帧（建议 1080p）
  │
  ├─ YOLOv8n 人头检测（每 2 帧）──────► 画面中的人头框（含后脑勺/低头）
  │      640×640, NMS
  │
  ├─ YuNet 人脸检测（每帧，原生分辨率）─► 可见正脸框 + 5 关键点
  │      │
  │      ▼
  │   按人脸框/眼距对齐成 64×64 裁剪
  │      │
  │      ▼
  │   FSA-Net 1x1（一次 batch 推理）──► yaw / pitch / roll
  │
  └─ 人头 ↔ 正脸 一对一匹配
         · 有正脸且 pitch ≥ 阈值 → 抬头
         · 有正脸但 pitch < 阈值 → 低头
         · 没有可见正脸的人头 → 低头 / 未露脸
```

- **人头检测**：`head-scut-yolov8n.onnx`，约 12MB，YOLOv8n 在教室/密集人群头部数据上微调。负责「不漏头」。
- **正脸检测**：`yunet-2023mar.onnx`，约 0.23MB，负责「找到能判断角度的正脸」。
- **头部姿态**：`fsanet-1x1.onnx`，约 1.2MB，输入按眼线对齐的 64×64 人脸 crop，输出头部欧拉角；比直接用 5 点几何公式稳定得多。
- **人头-正脸匹配**：正脸中心必须落在人头框内（允许 18% 外扩），一对一匹配；未匹配到正脸的人头直接计为「低头/未露脸」。
- **平滑**：抬头率使用约 0.9 秒半衰期的指数平滑；报告按人头观测数加权。

### 为什么不是单纯换 YOLO 检测器

- 普通 YOLO 检测「人/人体」，无法判断头是否抬起。
- YOLOv8-Face 的人脸框模型不带 5 点关键点时，仍需要第二套姿态模型；带关键点的权重多为 GPL。
- 本方案用 **YOLO 人头检测器 + YuNet 正脸 + FSA-Net 姿态** 三段式：人头检测保证分母完整，正脸和姿态模型只负责判断“看到脸的人是否抬头”。

### 实测数据（用户提供的 1080p 教室视频，约 140 秒）

| 指标 | 旧版 BlazeFace | 新版人头 + 姿态 |
|---|---|---|
| 单帧检测人头 | 约 1–9 | **80–100** |
| 抬头率 | 分母不全，跳动 | **约 40%–52%** |
| 无正脸人头 | 未计入 | 计入“低头/未露脸” |
| 推理耗时（Chromium WASM） | 约 65ms | **约 390ms** |
| 实际帧率 | 较快但漏检 | **约 2 FPS** |

大教室不需要每秒几十帧：抬头率是慢变量，2–3 FPS 足够。

## 缓存与离线

| 内容 | 位置 | 行为 |
|---|---|---|
| 三个人头/人脸/姿态模型 | IndexedDB `headup-cache` | 首次下载并持久化；下次直接读 buffer |
| ONNX Runtime WASM + loader | Cache Storage `headup-model-runtime-v3` | Service Worker CacheFirst |
| 应用壳（HTML/CSS/JS/图标） | Workbox precache | 离线可打开 |
| 设置 / 课堂历史 | localStorage | 仅统计数字，不含画面或人脸 |

首次加载约 28MB（ONNX Runtime 约 14MB + 三个人头/人脸/姿态模型约 14MB）。已验证流程：在线启动 → 刷新 → 断网刷新 → 仍能打开页面、读出模型并开始识别。设置中的「清除」会同时删除 IndexedDB 与 Cache Storage 中的模型副本。

## 使用建议

- **分辨率**：100+ 人大教室必须使用「原生 1920」；降分辨率会让远处小头看不清，姿态和召回都会下降。
- **机位**：手机固定在教室后方/侧前方高处，镜头尽量与视线齐平；不要俯拍太狠。
- **光线**：避免窗户逆光；让头部有均匀照明。
- **校准**：开始后先让多数同学自然抬头，点「以当前画面校准」，再把阈值调到 0° 左右。
- **保电**：开启观测时会尝试申请屏幕常亮；课堂中保持页面在前台。手机发热时可把帧率降到 2 FPS，但不要降分辨率。

## 已知限制

- 统计的是**画面中可检测到的人头**，完全被椅背/显示器/其他人挡住的人头无法计入，不代表教室绝对人数。
- 没有可见正脸的人头只能判断为「低头/未露脸」，无法给出具体抬头角度。
- 俯仰角由 FSA-Net 从对齐后的正脸 crop 估计；20px 以下的小脸仍会有角度误差，校准和阈值会明显影响结果。
- 密集大教室最多分析 150 个人头；超过上限的不计入。
- 视频录制依赖 `MediaRecorder`。Safari 通常生成 MP4，桌面 Chrome 可能生成 WebM；若浏览器不支持录制，仍可用截图。
- 网页无法访问 iOS 系统相册、Vision 框架或 Foundation Models；本项目的模型来自开源视觉模型，随站点分发并在手机本地缓存。
- PWA 不能像原生 App 一样在锁屏 / 后台持续分析。
- 本项目不做身份识别、不保存人脸特征、不提供考勤结论。

## 目录结构

```
public/
  models/
    head-scut-yolov8n.onnx      # 人头检测（AGPL-3.0）
    yunet-2023mar.onnx          # 正脸检测 + 5 关键点
    fsanet-1x1.onnx             # 头部姿态（yaw/pitch/roll）
    ort/                        # ONNX Runtime Web WASM + loader
  icons/                        # PWA / iOS 图标
src/
  components/                   # Welcome / Workspace / 报告 / 设置 / 图表
  hooks/                        # 相机、录像、屏幕常亮
  lib/
    detector.ts                 # 三模型编排、人头-正脸匹配、统计、平滑
    headDetector.ts             # YOLOv8n 人头检测 + NMS
    yunet.ts                    # YuNet 正脸检测
    headPoseModel.ts            # FSA-Net 姿态 batch 推理
    headPose.ts                 # 关键点 fallback / 数学工具
    modelCache.ts               # IndexedDB 三模型缓存
    metrics.ts                  # 课堂统计、CSV
    overlay.ts                  # Canvas 人头框 / 关键点
  App.tsx                       # 状态机与初始化流程
  styles.css
tests/                          # Vitest 单元测试
```

## 许可

**本项目整体采用 GNU Affero General Public License v3.0（AGPL-3.0）**，因为使用了 AGPL-3.0 的 YOLOv8n 人头检测权重。完整文本见 [LICENSE](LICENSE)。

- 人头检测模型：来自 [hajarAlshehri22/cv-project-Head-Detection-YOLOv8](https://github.com/hajarAlshehri22/cv-project-Head-Detection-YOLOv8)，基于 SCUT-HEAD 训练，模型元数据标注 AGPL-3.0。
- YuNet：OpenCV Zoo，Apache-2.0。
- FSA-Net：官方代码 Apache-2.0；ONNX 转换为 FSA-Net 1x1 权重。
- ONNX Runtime Web：MIT。

如果部署为公开网络服务，AGPL 要求向用户提供对应源代码；本项目仓库已公开。详见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

演示截图中的教室画面来自项目所有者提供的测试视频，仅用于界面预览，不随站点功能分发。
