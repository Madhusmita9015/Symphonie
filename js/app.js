import { ChordPlayer } from "./audio.js";
import { CHORDS, chordsFor, maskFingers, pitchName } from "./chords.js";
import { HandAssigner, HandGesture } from "./gestures.js";
import { lightPalm, palmSVG } from "./palm.js";
import { HandTracker, describeCameraError } from "./tracking.js";
import { CustomCursor, FrameGuard, HandOverlay, SilkBackground } from "./visuals.js";

const $ = (selector) => document.querySelector(selector);
const SIDES = ["Left", "Right"];
const HOLD_MIN_MS = 220;
const HOLD_MAX_MS = 800;
const LITE_KEY = "symphonie.lite";

/* ------------------------------ elements ------------------------------ */
const el = {
  video: $("#video"),
  stage: $("#stage"),
  overlay: $("#overlay"),
  hint: $("#hands-hint"),
  gate: $("#gate"),
  gateTitle: $("#gate-title"),
  gateCopy: $("#gate-copy"),
  gateError: $("#gate-error"),
  loadSteps: $("#load-steps"),
  start: $("#start"),
  tools: $("#stage-tools"),
  cameraOff: $("#stop-camera"),
  chipAudio: $("#chip-audio"),
  chipTrack: $("#chip-track"),
  status: $("#status"),
  fps: $("#m-fps"),
  ms: $("#m-ms"),
  delegate: $("#m-delegate"),
  keys: $("#keys"),
  read: { Left: $("#read-Left"), Right: $("#read-Right") },
  chord: { Left: $("#left-chord"), Right: $("#right-chord") },
  gesture: { Left: $("#left-gesture"), Right: $("#right-gesture") },
};

/* ------------------------------ state ------------------------------ */
const player = new ChordPlayer();
const assigner = new HandAssigner();
const gestures = { Left: new HandGesture("Left"), Right: new HandGesture("Right") };
const latest = { Left: null, Right: null };
const shown = { Left: null, Right: null }; // last readout key, to skip redundant DOM work
const lastSeen = { Left: -Infinity, Right: -Infinity };
const palms = {};
const tiles = {};
const keyEls = {};
const overlay = new HandOverlay(el.overlay);

let running = false;
let audioFailed = false;
let frameGap = 33; // smoothed time between tracking frames, in ms
let lastFrameTs = 0;
let lastHandsSeen = 0;
let statusKey = "";
let silk = null;

const setText = (node, text) => {
  if (node.textContent !== text) node.textContent = text;
};

/* ------------------------------ tracker ------------------------------ */
const tracker = new HandTracker(el.video, {
  onResults: handleResults,
  onCameraLost: () => {
    stopRunning();
    showGate("error", "The camera was disconnected. Reconnect it and press Reconnect.", "Reconnect");
  },
  onFault: (message) => {
    stopRunning();
    showGate("error", message, "Try again");
  },
});

/* ------------------------------ gate ------------------------------ */
const GATE_TITLES = { idle: "Play the air", loading: "Tuning in", error: "Let's fix that" };

function showGate(state, message = "", startLabel = "Start camera") {
  el.gate.hidden = false;
  el.gate.dataset.state = state;
  setText(el.gateTitle, GATE_TITLES[state]);
  el.loadSteps.hidden = state === "idle";
  el.gateError.hidden = !message;
  setText(el.gateError, message);
  el.gateCopy.hidden = state === "loading";
  setText(el.start, startLabel);
  el.start.disabled = state === "loading";
  el.tools.hidden = true;
}

function setStep(name, text, percent, flag = "") {
  const li = el.loadSteps.querySelector(`[data-step="${name}"]`);
  li.dataset.done = String(flag === "done");
  li.dataset.fail = String(flag === "fail");
  setText(li.querySelector(".state"), text);
  li.querySelector(".bar i").style.width = `${percent}%`;
}

/* ------------------------------ audio ------------------------------ */
async function ensureAudio() {
  if (player.running) return true;
  try {
    await player.resume();
    audioFailed = false;
  } catch (error) {
    console.error(error);
    audioFailed = true;
  }
  renderAudio(player.info());
  return player.running;
}

function renderAudio(info) {
  let tone = "idle";
  let text = "Audio off";
  if (audioFailed) {
    tone = "bad";
    text = "No audio";
  } else if (info.state === "running") {
    tone = "ok";
    const latency = ((info.baseLatency ?? 0) + (info.outputLatency ?? 0)) * 1000;
    text = latency > 0 ? `Audio ready · ${Math.round(latency)} ms` : "Audio ready";
  } else if (info.state === "suspended" || info.state === "interrupted") {
    tone = "warn";
    text = "Audio paused · click to resume";
  }
  el.chipAudio.dataset.tone = tone;
  setText(el.chipAudio.lastElementChild, text);
}
player.on(renderAudio);

// The first touch anywhere wakes the audio engine, before any key handler runs.
// Browsers can also pause audio later; any gesture brings it back.
for (const type of ["pointerdown", "keydown"]) {
  window.addEventListener(
    type,
    () => {
      if (!player.ctx || player.ctx.state !== "running") player.resume().catch(() => {});
    },
    { capture: true, passive: true },
  );
}

/** The one place every chord is played from: gestures and soundboard alike. */
function playChord(chord, source) {
  const go = () => {
    player.play(chord, source);
    flashKey(chord.id);
  };
  if (player.running) go();
  else ensureAudio().then((ok) => ok && go());
}

function flashKey(id) {
  const key = keyEls[id];
  key.classList.remove("ring");
  void key.offsetWidth;
  key.classList.add("ring", "hit");
  setTimeout(() => key.classList.remove("hit"), 220);
}

/* ------------------------------ soundboard and guide ------------------------------ */
const describeMask = (mask) =>
  maskFingers(mask)
    .map((f) => f[0].toUpperCase() + f.slice(1))
    .join(" + ");

function buildKeys() {
  for (const chord of CHORDS) {
    const key = document.createElement("button");
    key.type = "button";
    key.className = "key";
    key.dataset.chord = chord.id;
    key.dataset.hand = chord.hand;
    const tones = chord.notes.slice(1).map(pitchName).join(" · ");
    key.innerHTML = `<span class="k-hand" aria-hidden="true">${chord.hand[0]}</span>
      <span class="k-id">${chord.id}</span>
      <span class="k-name">${chord.name}</span>
      <span class="k-notes">${tones}</span>`;
    key.setAttribute("aria-label", `Play ${chord.name}: ${tones}`);
    // pointerdown for the lowest latency; Enter and Space arrive as a click with no pointer.
    key.addEventListener("pointerdown", (e) => {
      if (e.button === 0) playChord(chord, "Board");
    });
    key.addEventListener("click", (e) => {
      if (e.detail === 0) playChord(chord, "Board");
    });
    el.keys.append(key);
    keyEls[chord.id] = key;
  }
}

function buildGuide() {
  for (const hand of SIDES) {
    $(`#palm-${hand}`).innerHTML = palmSVG({ hand, mask: 31, labels: true });
    palms[hand] = $(`#palm-${hand} svg`);
    for (const chord of chordsFor(hand)) {
      const li = document.createElement("li");
      li.className = "tile";
      li.dataset.chord = chord.id;
      li.innerHTML = `${palmSVG({ hand, mask: chord.mask, folded: true })}
        <span class="id">${chord.id}</span>
        <span class="how">${chord.gesture}</span>`;
      li.title = `${chord.name}: ${chord.gesture}`;
      $(`#tiles-${hand}`).append(li);
      tiles[chord.id] = li;
    }
  }
}

/** Show what a hand is doing in the readout, the palm and the gesture list. */
function render(side, hand) {
  const { present, mask, active, live, fired } = hand;
  const key = `${present}|${mask}|${active?.id}|${live?.id}`;
  if (key !== shown[side] || fired) {
    shown[side] = key;
    const card = el.read[side];
    card.classList.toggle("idle", !present);
    card.classList.toggle("active", Boolean(active));
    if (fired) {
      card.classList.remove("fire");
      void card.offsetWidth;
      card.classList.add("fire");
    }
    setText(el.chord[side], active ? active.name : "—");
    let gesture = "No hand";
    if (present) {
      if (active) gesture = active.gesture;
      else if (live) gesture = `${live.gesture}: hold steady`;
      else if (mask === 0) gesture = "No fingers extended";
      else gesture = `${describeMask(mask)}: no chord for this hand`;
    }
    setText(el.gesture[side], gesture);
    lightPalm(palms[side], active ? active.mask : 0, present ? mask : 0);
    for (const chord of chordsFor(side)) tiles[chord.id].classList.toggle("on", chord === active);
  }
}

/* ------------------------------ tracking ------------------------------ */
function handleResults(results, ts) {
  // A hand may vanish for a frame or two. On a slow machine frames are far apart, so wait longer.
  if (lastFrameTs) frameGap = frameGap * 0.9 + Math.min(500, ts - lastFrameTs) * 0.1;
  lastFrameTs = ts;
  const hold = Math.min(HOLD_MAX_MS, Math.max(HOLD_MIN_MS, frameGap * 3));

  const found = assigner.assign(results, ts);
  const w = el.video.videoWidth;
  const h = el.video.videoHeight;
  const drawn = {};

  for (const side of SIDES) {
    const landmarks = found[side];
    if (landmarks) {
      lastSeen[side] = ts;
      lastHandsSeen = ts;
      latest[side] = landmarks;
      const out = gestures[side].update(landmarks, w, h, ts);
      if (out.trigger) playChord(out.trigger, side);
      drawn[side] = { landmarks, mask: out.mask, chord: out.active };
      render(side, { present: true, mask: out.mask, active: out.active, live: out.live, fired: Boolean(out.trigger) });
    } else if (latest[side] && ts - lastSeen[side] <= hold) {
      // Brief dropout: keep showing the last picture and do not reset the gesture.
      drawn[side] = { landmarks: latest[side], mask: gestures[side].mask, chord: gestures[side].trigger.active };
    } else {
      // The hand is really gone: forget it so the same gesture can play again when it returns.
      if (latest[side]) {
        latest[side] = null;
        gestures[side].reset();
      }
      render(side, { present: false, mask: 0, active: null, live: null, fired: false });
    }
  }
  overlay.draw(drawn);
  renderStatus(performance.now());
}

function renderStatus(now) {
  let key;
  let text;
  if (!running) {
    key = "off";
    text = "Camera is off. The soundboard still works.";
  } else {
    const count = SIDES.filter((s) => latest[s]).length;
    key = String(count);
    text =
      count === 2
        ? "Both hands tracked."
        : count === 1
          ? `${latest.Left ? "Left" : "Right"} hand tracked. Show the other hand to play both.`
          : "Hold a hand up with your palm to the camera.";
    el.hint.hidden = !(count === 0 && now - lastHandsSeen > 1500);
  }
  if (key !== statusKey) {
    statusKey = key;
    setText(el.status, text);
  }
}

function stopRunning() {
  running = false;
  lastFrameTs = 0;
  frameGap = 33;
  tracker.stop();
  for (const side of SIDES) {
    latest[side] = null;
    lastSeen[side] = -Infinity;
    gestures[side].reset();
    render(side, { present: false, mask: 0, active: null, live: null, fired: false });
  }
  assigner.reset();
  overlay.clear();
  el.stage.classList.remove("live");
  el.hint.hidden = true;
  setText(el.fps, "—");
  setText(el.ms, "—");
  setText(el.delegate, "—");
  el.chipTrack.dataset.tone = "idle";
  setText(el.chipTrack.lastElementChild, "Camera off");
  statusKey = "";
  renderStatus(performance.now());
}

async function startCamera() {
  showGate("loading", "", "Starting");
  setStep("model", "Downloading", 2);
  setStep("camera", "Waiting for permission", 8);
  el.chipTrack.dataset.tone = "busy";
  setText(el.chipTrack.lastElementChild, "Starting");

  // While the click is still fresh, wake the audio engine.
  ensureAudio();

  const modelPromise = tracker
    .loadModel((p) => setStep("model", `Downloading ${Math.round(p * 100)}%`, p * 90))
    .then((info) => {
      setStep("model", `Ready · ${info.delegate}`, 100, "done");
      return info;
    });
  const cameraPromise = tracker.startCamera().then((info) => {
    setStep("camera", `Ready · ${info.width}×${info.height}`, 100, "done");
    return info;
  });

  // Both run in parallel. Report a camera failure at once instead of waiting for the model,
  // which keeps downloading in the background so a retry is quick.
  modelPromise.catch(() => {});
  const settle = (p) => p.then((value) => ({ ok: true, value }), (reason) => ({ ok: false, reason }));
  const camera = await settle(cameraPromise);
  const model = camera.ok ? await settle(modelPromise) : null;
  if (!camera.ok || !model.ok) {
    tracker.stopCamera();
    const failure = camera.ok ? model.reason : camera.reason;
    if (!camera.ok) setStep("camera", "Not available", 100, "fail");
    else setStep("model", "Failed to load", 100, "fail");
    console.error(failure);
    el.chipTrack.dataset.tone = "bad";
    setText(el.chipTrack.lastElementChild, "Not running");
    showGate("error", describeCameraError(failure).message, "Try again");
    return;
  }

  const info = camera.value;
  el.stage.style.setProperty("--ar", String(info.width / info.height));
  el.stage.classList.add("live");
  el.gate.hidden = true;
  el.tools.hidden = false;
  running = true;
  lastHandsSeen = performance.now();
  statusKey = "";
  tracker.start();
  renderStatus(performance.now());
}

function stopCameraByUser() {
  tracker.stopCamera();
  stopRunning();
  showGate("idle", "", "Start camera");
}

function launch() {
  startCamera().catch((error) => {
    console.error(error);
    tracker.stopCamera();
    stopRunning();
    showGate("error", "Something went wrong while starting. Try again.", "Try again");
  });
}
el.start.addEventListener("click", launch);
el.cameraOff.addEventListener("click", stopCameraByUser);

// Real numbers only: detection rate, and the time spent per frame on detection, gesture logic, audio and drawing.
setInterval(() => {
  if (!running) return;
  const { fps, processMs } = tracker.stats;
  setText(el.fps, String(fps));
  setText(el.ms, `${processMs.toFixed(processMs < 10 ? 1 : 0)} ms`);
  setText(el.delegate, tracker.delegate ?? "—");
  el.chipTrack.dataset.tone = fps >= 12 ? "ok" : "warn";
  setText(el.chipTrack.lastElementChild, `${fps} FPS · ${Math.round(processMs)} ms`);
}, 500);

document.addEventListener("visibilitychange", () => {
  if (document.hidden) tracker.stop();
  else if (running) tracker.start();
});

/* ------------------------------ boot ------------------------------ */
function setLite(on) {
  document.documentElement.classList.toggle("lite", on);
  silk?.setLite(on);
}

function boot() {
  buildKeys();
  buildGuide();
  for (const side of SIDES) render(side, { present: false, mask: 0, active: null, live: null, fired: false });
  renderAudio(player.info());
  renderStatus(performance.now());

  let lite = false;
  try {
    lite = localStorage.getItem(LITE_KEY) === "1";
  } catch {
    /* storage unavailable */
  }
  silk = new SilkBackground($("#silk"), () => 0);
  silk.start();
  setLite(lite);
  // On a machine that cannot hold the frame rate, drop the costly effects so tracking stays responsive.
  if (!lite) {
    new FrameGuard(() => {
      setLite(true);
      try {
        localStorage.setItem(LITE_KEY, "1");
      } catch {
        /* storage unavailable */
      }
    }).start();
  }
  new CustomCursor();

  if (!navigator.mediaDevices?.getUserMedia) {
    showGate(
      "idle",
      window.isSecureContext
        ? "This browser cannot access a camera. The soundboard still works."
        : "The camera only works on https or http://localhost. The soundboard still works.",
    );
  } else {
    HandTracker.permissionState().then((status) => {
      if (!status) return;
      const note = () => {
        if (el.gate.dataset.state !== "idle") return;
        const denied = status.state === "denied";
        el.gateError.hidden = !denied;
        if (denied) setText(el.gateError, "Camera access is blocked for this page. Allow it from the address bar, then press Start.");
      };
      note();
      status.addEventListener("change", note);
    });
  }
}

boot();
