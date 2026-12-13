# 抬头率 · Head-Up

在 iPhone 浏览器里打开，用后置摄像头实时观察阶梯教室的抬头率。视觉推理全部在手机本地完成，画面不上传；首次加载约 15MB 的模型与推理运行时，之后从本机缓存直接启动。

> **系统要求**：iOS 16.4+ / iPadOS 16.4+ 的 Safari（使用 `requestVideoFrameCallback`、Service Worker、IndexedDB 等标准能力），桌面版 Safari / Chrome 也可用于调试。
>
> **隐私提示**：这是一个教学观察工具，不是考勤或监控系统。拍摄前请遵守学校的拍摄与数据规定，并提前告知学生。所有画面帧只在浏览器内存中处理，但请仍然尊重课堂参与者的知情权。

## 能做什么

- **大教室也能看到人**：在 1080p、100+ 人的阶梯教室视频里，单帧可稳定检测约 80–100 张人脸，而不是个位数。
- **实时抬头率**：画面中「抬头人数 / 可检测人脸数」，并给出累计值与课堂走势。
- **低头也计入分母**：YuNet 对侧脸、低头、后脑勺边缘的召回明显优于只做正面检测的 BlazeFace；某些完全被遮挡的人仍无法检测，报告会显示「画面覆盖」与检测人数。
- **本机推理**：ONNX Runtime Web（WASM）运行 YuNet，不使用云端 API；模型保存在 IndexedDB，推理运行时保存在 Service Worker 缓存，断网后再次打开仍可使用。
- **课堂录像 / 截图**：可录制原始相机画面（不含识别框），结束后在报告中下载；也可保存单帧截图。
- **课堂报告**：平均 / 最高 / 最低抬头率、画面覆盖、平均俯仰、趋势图、CSV 导出。
- **iPhone 优化**：PWA、可添加到主屏幕、前置 / 后置相机切换、屏幕常亮、安全区适配、移动端单列布局。
- **现场校准**：让画面中的同学自然抬头，一点校准即可把当前俯仰中位数设为 0°，适应不同机位和拍摄高度。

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

仓库已包含 [`netlify.toml`](netlify.toml)，无需手工填写构建参数：

- Build command：`npm run build`
- Publish directory：`dist`
- Node：22

在 Netlify 里选择 **Add new site → Import an existing project**，连接 GitHub 仓库 `head-up-recognize` 即可。Netlify 会自动启用 HTTPS、缓存策略、SPA 回退，以及 `.wasm` / `.mjs` 的 MIME 类型。

也可以使用 Netlify CLI：

```bash
npm i -g netlify-cli
netlify login
npm run build
netlify deploy --prod --dir=dist
```

部署完成后，用 iPhone Safari 打开 Netlify 分配的 `https://*.netlify.app` 地址；首次点击「开启摄像头」会下载并缓存模型。

[![Deploy to Netlify](https://www.netlify.com/img/deploy/button.svg)](https://app.netlify.com/start/deploy?repository=https://github.com/yaohengkai/head-up-recognize)

### 在 iPhone 上使用

1. 用 Safari 打开 HTTPS 地址。
2. 点击「开启摄像头」，允许相机权限。
3. 建议「分享 → 添加到主屏幕」，之后从主屏幕全屏打开。
4. 横放手机、固定机位，让整间教室进入画面；后置摄像头画质更好。
5. 首次加载会下载 ONNX Runtime 与 YuNet（约 15MB）。再次打开时从本机缓存读取。

## 识别原理

```
相机帧（建议 1080p）
  │
  ├─ 缩放/补齐到 32 的倍数 ──► ONNX Runtime Web (WASM)
  │
  ├─ YuNet（OpenCV Zoo，2023mar）
  │      · 多尺度 8/16/32 输出，适配 10–1000px 人脸
  │      · 输出人脸框 + 5 个关键点：左右眼、鼻尖、左右嘴角
  │      · NMS 后最多保留 150 张脸
  │
  └─ 关键点几何姿态
         · 用眼线法线投影消除 roll
         · 鼻尖相对眼线的垂直位置 / 眼距 → 俯仰角
         · 俯仰角 + 校准偏移 ≥ 阈值 → 抬头
```

- **模型**：`yunet-2023mar.onnx`，约 0.23MB。
- **运行时**：ONNX Runtime Web 1.31 WASM，单线程 SIMD，兼容没有 COOP/COEP 的普通静态托管。
- **全姿态**：YuNet 是 WIDER FACE 上表现很强的小脸检测器，侧脸、低头的召回远高于 MediaPipe BlazeFace 的正面检测。我们用它在 1080p 原生分辨率跑，而不是把整帧缩到 640。
- **关键点姿态**：`headPose.ts` 把眼线旋转到水平、法线投影鼻尖，再归一化眼距，最后映射为俯仰角。模型估算的是头部俯仰角，不是视线追踪。

### 为什么没有直接用 YOLO？

- 普通 YOLO 是**人体/物体检测**，只能给出“人在画面里”，不能判断头是否抬起；YOLO-Pose 的头关键点在远距离小脸上也常常退化。
- 带 5 点人脸关键点的 YOLOv8-Face 权重多为 **GPL-3.0**，与当前 MIT 项目不兼容；不带关键点的 YOLOv8n-Face（MIT）只能做检测，仍需要第二套姿态模型。
- YuNet 原生输出 5 个关键点，Apache-2.0 许可，模型只有 0.23MB；在本次提供的 1080p、100+ 人视频上，实测比 YOLO-Face 的“检测框 + 二次姿态”方案更轻、更直接。

### 实测数据（用户提供的 1080p 教室视频，约 140 秒）

| 指标 | 旧版 BlazeFace + FaceLandmarker | 新版 YuNet |
|---|---|---|
| 单帧检测人脸 | 约 1–9 张 | 76–101 张 |
| 抬头率 | 因分母过小而虚高/跳动 | 约 37%–55%，中位数 45% |
| 分析分辨率 | 960px | 原生 1920px |
| 推理耗时（Chromium WASM） | 约 65ms | 约 145–170ms |
| 实际帧率 | 受限于 960 输入 | 约 2–3 FPS |

大教室不需要每秒几十帧：抬头率是慢变量，2–3 FPS 足够。降分辨率会显著降低远处小脸的关键点精度，**不建议为了帧率把 100 人教室降到 1280 以下**。

## 缓存与离线

| 内容 | 位置 | 行为 |
|---|---|---|
| YuNet ONNX 模型 | IndexedDB `headup-cache` | 首次下载并持久化；下次直接读 buffer |
| ONNX Runtime WASM + loader | Cache Storage `headup-model-runtime-v3` | Service Worker CacheFirst |
| 应用壳（HTML/CSS/JS/图标） | Workbox precache | 离线可打开 |
| 设置 / 课堂历史 | localStorage | 仅统计数字，不含画面或人脸 |

首次加载总量约 15MB（ONNX Runtime 约 14MB + 模型 0.23MB）。已验证流程：在线启动 → 刷新 → 断网刷新 → 仍能打开页面、读出模型并开始识别。设置中的「清除」会同时删除 IndexedDB 与 Cache Storage 中的模型副本。

## 使用建议

- **分辨率**：100+ 人大教室必须使用「原生 1920」；手机摄像头本身建议 1080p。降低分辨率会让远处小脸的关键点抖动，抬头率偏高。
- **机位**：手机固定在教室后方或侧前方高处，镜头尽量与视线齐平；不要俯拍太狠。
- **光线**：避免窗户逆光；让面部有均匀照明。
- **校准**：开始后先让多数同学自然抬头，点「以当前画面校准」，再把阈值调到 -10° ~ -15° 左右。
- **保电**：开启观测时会尝试申请屏幕常亮；课堂中保持页面在前台。手机发热时可把帧率降到 2 FPS，但不要降分辨率。
- **隐私**：录像只存在浏览器内存中，结束报告后可下载；不会自动上传，也不写入服务器。

## 已知限制

- 统计的是**画面中可被检测到的人脸**，不代表教室绝对人数。完全被显示器、手臂、椅背遮住或背对镜头的人不会被计入。
- 在超远/超小（小于约 10px）的人脸上，5 点关键点不足以可靠判断俯仰；请让手机靠近一些或使用更高分辨率。
- 抬头率是「头部俯仰」代理指标，不等于注意力、视线或学习效果；请结合课堂情境理解。
- 密集大教室最多分析 150 张人脸；超过上限的人脸不计入。
- 视频录制依赖 `MediaRecorder`。Safari 通常生成 MP4，桌面 Chrome 可能生成 WebM；若浏览器不支持录制，仍可用截图。
- 网页无法访问 iOS 系统相册、Vision 框架或 Foundation Models；本项目的模型来自开源视觉模型，随站点分发并在手机本地缓存。
- PWA 不能像原生 App 一样在锁屏 / 后台持续分析；屏幕常亮只能尽力保持前台运行。
- 本项目不做身份识别、不保存人脸特征、不提供考勤结论。

## 目录结构

```
public/
  models/
    yunet-2023mar.onnx          # YuNet 人脸检测 + 5 关键点
    ort/                        # ONNX Runtime Web WASM + loader
  icons/                        # PWA / iOS 图标
src/
  components/                   # Welcome / Workspace / 报告 / 设置 / 图表
  hooks/                        # 相机、录像、屏幕常亮
  lib/
    detector.ts                 # YuNet 推理、每帧统计、平滑
    yunet.ts                    # ONNX Runtime 会话 + 预处理 + 解码 + NMS
    headPose.ts                 # 5 关键点姿态数学
    modelCache.ts               # IndexedDB 模型缓存
    metrics.ts                  # 课堂统计、CSV
    overlay.ts                  # Canvas 人脸框 / 关键点
  App.tsx                       # 状态机与初始化流程
  styles.css
tests/                          # Vitest 单元测试
```

## 许可

代码以 MIT 许可发布。YuNet 模型来自 [OpenCV Zoo](https://github.com/opencv/opencv_zoo/tree/main/models/face_detection_yunet)（Apache-2.0），ONNX Runtime Web 来自 Microsoft（MIT）。详见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

演示截图中的教室画面来自项目所有者提供的测试视频，仅用于界面预览，不随站点功能分发。
