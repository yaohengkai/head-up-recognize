# Third-party notices

## Google MediaPipe

This project bundles the following MediaPipe Tasks runtime and model assets:

- `@mediapipe/tasks-vision` (Apache License 2.0)
  - `public/models/wasm/vision_wasm_internal.js`
  - `public/models/wasm/vision_wasm_internal.wasm`
- `face_detection_full_range_sparse.tflite` from the MediaPipe assets bucket
  - https://storage.googleapis.com/mediapipe-assets/face_detection_full_range_sparse.tflite
- `face_landmarker_v2.task` from the MediaPipe assets bucket
  - https://storage.googleapis.com/mediapipe-assets/face_landmarker_v2.task

MediaPipe is Copyright 2023 The MediaPipe Authors and is licensed under the
Apache License, Version 2.0: https://www.apache.org/licenses/LICENSE-2.0

The model files are distributed for on-device inference. This project does not
modify them.

## Demo imagery

Screenshots under `docs/screenshots/` use free Pexels photographs by
Yan Krukau and RDNE Stock project under the Pexels License. They are not part
of the application bundle and are not used at runtime.

## Fonts and icons

The app icon is an original vector/raster asset generated for this project.
The UI uses the device's system font stack (SF Pro / PingFang SC on iOS); no
font files are bundled.
