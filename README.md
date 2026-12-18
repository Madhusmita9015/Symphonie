# Symphonie

### Turn hand gestures into music.

Symphonie is a camera-based application that recognizes hand gestures and plays musical chords in real time. No physical instrument needed.

<p align="center">
  <img src="assets/symphonie-demo.gif" alt="Symphonie demo" width="85%">
</p>

## Features

- Real-time hand tracking using a webcam.
- 14 hand gestures mapped to musical chords.
- Independent two-hand gesture recognition.
- Instant chord playback.
- Interactive 14-chord soundboard.
- Live processing time and FPS display.

## Gesture Mapping

| Hand | Gesture | Chord |
|---|---|---|
| Right | Open palm | C |
| Right | Index | D |
| Right | Index + Middle | E |
| Right | Index + Middle + Ring | F |
| Right | Four fingers | G |
| Right | Thumb | A |
| Right | Thumb + Index | Am |
| Right | Thumb + Index + Middle | Dm |
| Right | Thumb + Index + Little | Em |
| Right | Thumb + Little | Bm |
| Left | Open palm | C7 |
| Left | Index | D7 |
| Left | Index + Middle | E7 |
| Left | Index + Ring | G7 |

## Tech Stack

- HTML, CSS, JavaScript
- MediaPipe Hands
- Web Audio API

## Run Locally

```bash
git clone https://github.com/YOUR_USERNAME/Symphonie.git
cd Symphonie
python -m http.server 8080
```

Open `http://localhost:8080` in your browser and allow camera access.

## Project Status

🚧 Under development — first MVP.

---

<p align="center"><em>Feel the music. Move your hands.</em></p>
