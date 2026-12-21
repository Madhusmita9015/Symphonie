# Browser tests

These drive a real headless Chromium through the whole app. They are separate from `npm test` because they need packages and fixtures the app itself never uses (the app loads the same things from CDNs).

1. In a fixtures folder (`tests/browser/fixtures/`, or set `SYMPHONIE_FIXTURES`), run
   `npm i puppeteer-core @sparticuz/chromium @mediapipe/tasks-vision@0.10.21`
2. Put the official model there as `hand_landmarker.task`
   (`https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task`).

All CDN requests are routed to those local copies. Run any file with `node tests/browser/<name>.mjs`:

| File | What it proves |
| --- | --- |
| `t-board.mjs` | All 14 soundboard keys with no camera: exact notes, voice counts, pitch classes in the real output, loudness, no clipping, keyboard access |
| `t-cam.mjs` | Real MediaPipe on a camera stream, then all 14 gestures through tracker, finger state, chord, audio and UI; both hands together; jitter; non-chord shapes |
| `t-err.mjs` | Permission denied, no camera, camera busy, library or model unreachable, unplugged camera, insecure origin, `file://` |
| `t-ui.mjs` | Layout at 1440, 768, 390 and 320 px: no sideways scroll, tappable keys, 4:3 camera frame |
| `t-cursor.mjs` | The custom cursor |
| `t-leak.mjs` | 197 chords, then heap, DOM and listeners return to baseline |

`t-cam.mjs` replaces MediaPipe's detection with scripted landmark frames (from `tests/hand-model.js`) while a real camera stream and the real model run, and it reports latency in camera frames because the headless browser presents far fewer than 30 frames per second.
