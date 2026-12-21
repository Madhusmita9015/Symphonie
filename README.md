# Symphonie

#### Turn hand gestures into music.

Symphonie is an experimental, browser-native musical interface that translates hand gestures into real-time harmonic output. It uses a webcam for gesture input and synthesizes sound directly in the browser — no physical instrument or backend required.

# Project Status

## 🚧 Under development — first MVP.

This release represents the initial public implementation. Core interaction and audio pathways are operational, while usability, tracking behaviour and the overall experience remain subject to refinement.

## Core Capabilities

- Real-time hand tracking through a webcam.
- Fourteen gesture-to-chord mappings across both hands.
- Independent recognition and triggering for left and right hands.
- Browser-generated chord playback through the Web Audio API.
- A fourteen-key soundboard that can be used without camera input.
- Live frame-rate and processing-time indicators.

## Interaction Model

Present your palm towards the camera and extend the fingers corresponding to a mapped gesture. The application interprets the hand landmarks, resolves the gesture, and triggers its associated chord after a brief stability interval.

| Input | Gesture | Output |
|---|---|---|
| Right hand | Open palm | C Major |
| Right hand | Index | D Major |
| Right hand | Index + Middle | E Major |
| Right hand | Index + Middle + Ring | F Major |
| Right hand | Four fingers | G Major |
| Right hand | Thumb | A Major |
| Right hand | Thumb + Index | A Minor |
| Right hand | Thumb + Index + Middle | D Minor |
| Right hand | Thumb + Index + Little | E Minor |
| Right hand | Thumb + Little | B Minor |
| Left hand | Open palm | C7 |
| Left hand | Index | D7 |
| Left hand | Index + Middle | E7 |
| Left hand | Index + Ring | G7 |

## Technical Foundation

| Layer | Implementation |
|---|---|
| Interface | HTML5 and CSS |
| Application logic | JavaScript (ES modules) |
| Hand tracking | MediaPipe Hands |
| Landmark interpretation | Custom gesture classification and trigger logic |
| Audio synthesis | Web Audio API |
| Local serving | Node.js or Python |
| Verification | Node.js built-in test runner |

The application performs camera processing locally in the browser. Video frames are not uploaded to an application backend. The initial hand-tracking runtime and model are fetched from their respective external CDNs when required.

## Run Locally

**Requirements:** Node.js 18+ or Python 3, and a modern browser with camera support.

```bash
git clone https://github.com/Madhusmita9015/Symphonie.git
cd Symphonie
npm start
```

Open [http://localhost:8080](http://localhost:8080), select **Start camera**, and grant camera permission.

Alternatively, serve the directory with Python:

```bash
python3 -m http.server 8080
```

Camera access requires localhost or HTTPS. Opening `index.html` directly from the filesystem is not supported.

## Verification

Run the dependency-free unit suite:

```bash
npm test
```

The current suite contains 53 tests covering chord definitions, gesture classification, noisy and rotated hand poses, trigger stability, two-hand independence and hand identity assignment. Browser-level checks are provided separately under `tests/browser/`.

## Repository Structure

```text
.
├── css/
│   └── app.css
├── js/
│   ├── app.js
│   ├── audio.js
│   ├── chords.js
│   ├── gestures.js
│   ├── palm.js
│   ├── tracking.js
│   └── visuals.js
├── tests/
│   ├── browser/
│   ├── chords.test.js
│   ├── gestures.test.js
│   └── hand-model.js
├── tools/
│   └── serve.js
├── index.html
├── package.json
└── README.md
```

---

<p align="center"><em>Feel the music. Move your hands.</em></p>
