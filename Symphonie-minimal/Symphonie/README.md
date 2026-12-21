# Symphonie

Show a finger shape to your webcam and it plays a chord. Ten chords on the right hand, four on the left, both hands at once. A 14-key soundboard plays the same chords with a click and works without a camera.

Plain HTML, CSS and JavaScript. MediaPipe Hands for tracking, Web Audio for sound. No build step, no backend, nothing stored or uploaded.

## Run it locally

You need a browser with a camera, and either Node 18+ or Python 3.

```bash
cd Symphonie
npm start                       # serves http://localhost:8080
# without Node:
python3 -m http.server 8080
```

Open **http://localhost:8080** in Chrome, Edge, Firefox or Safari and press **Start camera**, then allow camera access.

- The page must be opened through `http://localhost` (or `https`). Opening `index.html` directly from disk blocks the camera and the scripts, and the page will tell you so.
- The first start needs internet to download the hand model and the MediaPipe runtime (jsDelivr and Google storage). Nothing else is downloaded: all sound is generated in the browser.
- Video is processed on your device and never uploaded.

## The gestures

Palm toward the camera. **Extend exactly the listed fingers and fold the rest.** Keep the thumb tucked against the palm unless it is listed.

| Right hand | Chord | | Left hand | Chord |
| --- | --- | --- | --- | --- |
| Open palm | C Major | | Open palm | C7 |
| Index | D Major | | Index | D7 |
| Index + Middle | E Major | | Index + Middle | E7 |
| Index + Middle + Ring | F Major | | Index + Ring | G7 |
| Index + Middle + Ring + Little | G Major | | | |
| Thumb only | A Major | | | |
| Thumb + Index | A Minor | | | |
| Thumb + Index + Middle | D Minor | | | |
| Thumb + Index + Little | E Minor | | | |
| Thumb + Little | B Minor | | | |

A chord sounds once the shape has held steady for a moment (about a tenth of a second), so fingers passing through other shapes on the way do not play. Holding a shape does not repeat the chord. To play it again, relax the hand and make the shape again. Any other shape, and a closed fist, play nothing.

The page shows what it sees: the **Detected** panel names the hand, the shape and the chord; the palm illustrations light the fingers being read; the matching gesture tile and soundboard key light up. **FPS** and **Processing** are measured from the running tracker. Processing is the full time spent on a frame: detection, gesture logic, audio trigger and drawing.

## Soundboard

C, D, E, F, G, A, Am, Dm, Em, Bm, C7, D7, E7, G7. Each key plays the complete chord (a bass note plus the chord tones) through the same audio engine the camera uses. Keys work by mouse, touch, and keyboard (Tab to a key, then Enter or Space).

## If something does not work

| Symptom | What to do |
| --- | --- |
| "Camera access is blocked" | Click the camera icon in the address bar, allow it, press **Try again** |
| "The camera is busy" | Close other apps or tabs using the camera |
| "Could not load the hand tracking library / model" | You are offline or a network filter blocks jsDelivr or storage.googleapis.com |
| Left and right are swapped | Your camera or driver is already mirroring the picture. Turn that driver option off |
| A chord fires from the wrong shape, or misses | Show the palm squarely to the camera, fully extend the listed fingers, fully fold the others, and keep the whole hand in view with decent light |
| Heavy blur effects, low FPS | The page switches to lighter visuals by itself when it cannot hold about 22 fps |

## Code map

| File | Role |
| --- | --- |
| `js/chords.js` | The 14 chords: finger combination, hand, name, notes |
| `js/gestures.js` | Finger extension from landmarks, steadiness and trigger logic, left/right identification |
| `js/tracking.js` | Camera and MediaPipe: loading, one detection per camera frame, error classification |
| `js/audio.js` | Synthesized piano, voice groups for right hand, left hand and soundboard, limiter |
| `js/palm.js` | Palm and gesture illustrations (SVG) |
| `js/visuals.js` | Silk background, custom cursor, hand overlay, frame-rate guard |
| `js/app.js` | Wires everything together |

## Tests

`npm test` runs 53 dependency-free unit tests: the 14 gestures from 300 rotated, noisy hand poses each, trigger behaviour (single fire, holds, jitter, transitions, two hands), hand identity, and the chord notes. Browser tests that drive a real Chromium are in `tests/browser/` (see its README).
