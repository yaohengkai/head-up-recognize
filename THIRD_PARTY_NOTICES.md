# Third-party notices

## YuNet face detector

- Model: `face_detection_yunet_2023mar.onnx` from the OpenCV Model Zoo
  - https://github.com/opencv/opencv_zoo/tree/main/models/face_detection_yunet
  - License: Apache License 2.0
  - Copyright (C) 2021, Shenzhen Institute of Artificial Intelligence and
    Robotics for Society; third-party copyrights are property of their
    respective owners.
- The ONNX input/output shape metadata was relaxed for this project so the
  fully-convolutional network can accept 1080p input instead of being
  restricted to 640×640. The weights themselves are unchanged.

## ONNX Runtime Web

- Package: `onnxruntime-web` 1.31.1
  - https://github.com/microsoft/onnxruntime
  - License: MIT
  - The WASM runtime is bundled under `public/models/ort/` for offline,
    on-device inference.

## React / Vite / Workbox

React is MIT-licensed. Vite is MIT-licensed. Workbox is MIT-licensed. Their
licenses are included in the corresponding npm packages.

## Demo imagery

The screenshots under `docs/screenshots/` use frames from the test video
supplied by the project owner. They are not part of the application bundle and
are not used at runtime.

## Fonts and icons

The app icon is an original vector/raster asset generated for this project.
The UI uses the device's system font stack (SF Pro / PingFang SC on iOS); no
font files are bundled.
