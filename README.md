# 抬头率 · Head-Up

> GitHub 仓库：`yaohengkai/head-up-recognize` · Netlify 静态部署配置已内置。

在 iPhone 浏览器里打开，用后置摄像头实时观察阶梯教室的抬头率。视觉推理全部在手机本地完成，画面不上传；首次加载约 16MB 的模型与推理运行时，之后从本机缓存直接启动。

> **系统要求**：iOS 16.4+ / iPadOS 16.4+ 的 Safari（使用 `requestVideoFrameCallback`、Service Worker、IndexedDB 等标准能力），桌面版 Safari / Chrome 也可用于调试。
>
> **隐私提示**：这是一个教学观察工具，不是考勤或监控系统。拍摄前请遵守学校的拍摄与数据规定，并提前告知学生。所有画面帧只在浏览器内存中处理，但请仍然尊重课堂参与者的知情权。

## 能做什么

- **实时抬头率**：画面中「抬头人数 / 可检测人脸数」，并给出累计值与课堂走势。
- **低头也能被看到**：针对阶梯教室场景，用全姿态检测 + 三维姿态矩阵混合判定，尽量减少侧脸、低头、眼镜与刘海造成的漏检；这是普通正面人脸检测最容易出偏差的部分。
- **本机推理**：MediaPipe WASM + WebGL，不使用云端 API；模型保存在 IndexedDB，推理运行时保存在 Service Worker 缓存，断网后再次打开仍可使用。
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

## 部署到 Netlify

仓库已包含 [`netlify.toml`](netlify.toml)，无需手工填写构建参数：

- Build command：`npm run build`
- Publish directory：`dist`
- Node：22

在 Netlify 里选择 **Add new site → Import an existing project**，连接 GitHub 仓库 `head-up-recognize` 即可。Netlify 会自动启用 HTTPS、缓存策略、SPA 回退和 `.wasm` 的 MIME 类型。

也可以使用 Netlify CLI：

```bash
npm i -g netlify-cli
netlify login
npm run build
netlify deploy --prod --dir=dist
```

部署完成后，用 iPhone Safari 打开 Netlify 分配的 `https://*.netlify.app` 地址；首次点击「开启摄像头」会下载并缓存模型。

[![Deploy to Netlify](https://www.netlify.com/img/deploy/button.svg)](https://app.netlify.com/start/deploy?repository=https://github.com/yaohengkai/head-up-recognize)

```bash
npm run build
npm run preview   # http://localhost:4173
npm test          # 15 项单元测试
npm run check     # TypeScript 类型检查
```

## 在 iPhone 上使用

相机 API 要求 HTTPS。推荐以下任一方式：

### 方式 A：部署到 HTTPS 静态托管（推荐）

构建产物在 `dist/`，是纯静态站点。可以直接部署到：

- **Vercel**：导入仓库，Build Command `npm run build`，Output Directory `dist`。
- **Cloudflare Pages**：Build Command `npm run build`，Build output directory `dist`。
- **Netlify**：同样配置；发布 `dist/`。
- 任意支持 HTTPS 的静态服务器（Nginx、Caddy、OSS + CDN）。

随后在 iPhone Safari 打开 `https://你的域名/`：

1. 点击「开启摄像头」，允许相机权限。
2. 建议「分享 → 添加到主屏幕」，之后从主屏幕打开可全屏运行。
3. 架好手机，让画面覆盖 8–20 位同学；使用后置摄像头画质更好。
4. 首次加载会下载模型（约 16MB）。再次打开时模型从 IndexedDB 读取，通常几秒内启动。

### 方式 B：临时 HTTPS 隧道（快速试用）

```bash
npm run build
npm run preview
# 另开一个终端
cloudflared tunnel --url http://localhost:4173
```

把隧道输出的 `https://xxx.trycloudflare.com` 地址在 iPhone Safari 打开。隧道地址是公网可访问的，仅用于试用；正式课堂请使用自己控制的 HTTPS 域名。

> Safari 不允许网页直接调用 iOS 的 Vision / Core ML 框架。本项目的「设备端 AI」由浏览器内的 WebAssembly / WebGL 推理实现，这是网站形态下最接近系统本地模型的方式；所有推理仍然发生在 iPhone 上，且模型文件会缓存到手机。

## 识别原理

```
相机帧
  │
  ├─ Full-range BlazeFace 人脸检测（每帧）─────┐
  │      · 对侧脸、低头、远处人脸召回更好       │
  │      · 输出 6 个面部关键点                  │
  │                                             ▼
  ├─ Face Landmarker v2（隔帧）────────── 精确 3D 姿态矩阵
  │                                             │
  │                                             ▼
  └──────────────────────────────────── 按人脸框匹配
                                               │
                ┌──────────────────────────────┴─────────────┐
                ▼                                            ▼
        有姿态矩阵：pitch 直接读取                 无矩阵（多为侧脸/低头）：
        （准确、稳定）                             用关键点几何估算 pitch
                └──────────────────┬─────────────────────────┘
                                   ▼
                     俯仰角 + 校准偏移 ≥ 阈值  → 抬头
```

- **全姿态人脸检测**：`face_detection_full_range_sparse.tflite`，约 0.66MB，负责「不漏人」。
- **三维姿态矩阵**：`face_landmarker_v2.task`，约 1.3MB，负责正面 / 半侧面人脸的精确 pitch。
- **关键点兜底**：当姿态模型检测不到侧脸时，用两眼、鼻尖、嘴巴的几何关系估算俯仰；用眼线法线投影消除头部侧倾（roll）的影响。
- **平滑**：抬头率使用约 0.9 秒半衰期的指数平滑，避免单帧抖动；课堂统计按人脸观测数加权。

这套组合解决了一个常见问题：只跑 Face Landmarker 时，低头/侧脸会直接从分母中消失，导致抬头率虚高。现在低头的人仍会被检测器抓到，并计入「低头」。

## 缓存与离线

| 内容 | 位置 | 行为 |
|---|---|---|
| 两个视觉模型 | IndexedDB `headup-cache` | 首次下载并持久化；下次直接读 buffer |
| WASM 运行时 + 模型网络副本 | Cache Storage `headup-model-runtime-v2` | Service Worker CacheFirst |
| 应用壳（HTML/CSS/JS/图标） | Workbox precache | 离线可打开 |
| 设置 / 课堂历史 | localStorage | 仅统计数字，不含画面或人脸 |

首次加载总量约 16MB。已验证流程：在线启动 → 刷新 → 断网刷新 → 仍能打开页面、读出模型并开始识别。设置中的「清除」会同时删除 IndexedDB 与 Cache Storage 中的模型副本。

## 使用建议

- **机位**：手机固定在后排或侧前方，镜头尽量与视线齐平；不要俯拍太狠。画面覆盖 8–20 位同学即可，不追求整间教室。
- **光线**：避免窗户逆光；让面部有均匀照明。
- **距离**：人脸在图里至少占 3% 高度。画面太远时，设置里把分析分辨率调成「清晰」。
- **校准**：开始后先让多数同学自然抬头，点「以当前画面校准」，再把阈值调到 -10° ~ -15° 左右。
- **保电**：开启观测时会尝试申请屏幕常亮；课堂中保持页面在前台。手机发热时会自动降频，可降低分析帧率 / 分辨率。
- **数据**：录像只存在浏览器内存中，结束报告后可下载；不会自动上传，也不写入服务器。

## 已知限制

- 统计的是**画面中可被检测到的人脸**，不代表教室绝对人数。被显示器、手臂、椅背遮住，或完全背对镜头的人不会被计入。
- 抬头率是「头部俯仰」代理指标，不等于注意力、视线或学习效果；请结合课堂情境理解。
- 密集大教室中，最远 / 最小的人脸可能低于检测下限；最多分析 20 张人脸。
- 视频录制依赖 `MediaRecorder`。Safari 通常生成 MP4，桌面 Chrome 可能生成 WebM；若浏览器不支持录制，仍可用截图。
- 网页无法访问 iOS 系统相册、Vision 框架或 Foundation Models；本项目的模型来自开源视觉模型，随站点分发并在手机本地缓存。
- PWA 不能像原生 App 一样在锁屏 / 后台持续分析；屏幕常亮只能尽力保持前台运行。
- 本项目不做身份识别、不保存人脸特征、不提供考勤结论。

## 目录结构

```
public/
  models/
    face_detection_full_range_sparse.tflite
    face_landmarker_v2.task
    wasm/vision_wasm_internal.{js,wasm}
  icons/                       # PWA / iOS 图标
src/
  components/                  # Welcome / Workspace / 报告 / 设置 / 图表
  hooks/                       # 相机、录像、屏幕常亮
  lib/
    detector.ts                # 双模型推理 + 人脸匹配 + 平滑
    headPose.ts                # 矩阵 / 关键点姿态数学
    modelCache.ts              # IndexedDB 模型缓存
    metrics.ts                 # 课堂统计、CSV
    overlay.ts                 # Canvas 人脸框
  App.tsx                      # 状态机与初始化流程
  styles.css
tests/                         # Vitest 单元测试
```

## 许可

代码以 MIT 许可发布。视觉模型与运行时来自 Google MediaPipe（Apache-2.0），详见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

演示截图中的课堂画面来自 Pexels 免费素材（Yan Krukau / RDNE Stock project，Pexels License），仅用于界面预览，不随站点功能分发。
