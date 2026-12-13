# Third-party notices

## YOLOv8n classroom head detector (AGPL-3.0)

- Model: `head-scut-yolov8n.onnx`
- Source: https://github.com/hajarAlshehri22/cv-project-Head-Detection-YOLOv8
- Trained on SCUT-HEAD; the ONNX metadata declares:
  `AGPL-3.0 License (https://ultralytics.com/license)`
- Because this model is AGPL-3.0, the combined Head-Up project is distributed
  under **AGPL-3.0**. The complete license text is in `LICENSE`.
- If you deploy this project as a network service, AGPL-3.0 requires that the
  corresponding source code be made available to users. This repository is
  public for that purpose.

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

## FSA-Net head pose

- Architecture and original weights: FSA-Net (CVPR 2019)
  - https://github.com/shamangary/FSA-Net
  - License: Apache-2.0
- ONNX 1×1 conversion used for this project; batch input metadata was made
  dynamic so 80–100 faces can be estimated in one ONNX Runtime call.

## ONNX Runtime Web

- Package: `onnxruntime-web` 1.31.1
  - https://github.com/microsoft/onnxruntime
  - License: MIT

## React / Vite / Workbox

React, Vite and Workbox are MIT-licensed. Their licenses are included in the
corresponding npm packages.

## Demo imagery

The screenshots under `docs/screenshots/` use frames from the test video
supplied by the project owner. They are not part of the application bundle and
are not used at runtime.

## Fonts and icons

The app icon is an original vector/raster asset generated for this project.
The UI uses the device's system font stack (SF Pro / PingFang SC on iOS); no
font files are bundled.
