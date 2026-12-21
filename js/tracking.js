/**
 * Camera and MediaPipe hand tracking.
 * Real landmarks only. Detection runs once per new camera frame, never on a
 * repeated one, and results are handed to the app untouched.
 */

const VERSION = "0.10.21";
const BUNDLES = [
  `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${VERSION}/vision_bundle.mjs`,
  `https://unpkg.com/@mediapipe/tasks-vision@${VERSION}/vision_bundle.mjs`,
];
const WASM_BASES = [
  `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${VERSION}/wasm`,
  `https://unpkg.com/@mediapipe/tasks-vision@${VERSION}/wasm`,
];
const MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";

const METADATA_TIMEOUT_MS = 8000;

export class TrackerError extends Error {
  constructor(code, message, cause) {
    super(message);
    this.name = "TrackerError";
    this.code = code;
    this.cause = cause;
  }
}

export function describeCameraError(error) {
  if (error instanceof TrackerError) return error;
  const name = error?.name ?? "";
  if (name === "NotAllowedError" || name === "PermissionDeniedError" || name === "SecurityError") {
    return new TrackerError(
      "PERMISSION",
      "Camera access is blocked. Allow the camera for this page from the address bar, then try again.",
      error,
    );
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError") {
    return new TrackerError(
      "NO_CAMERA",
      "No camera was found. Connect one and try again, or play with the keys below.",
      error,
    );
  }
  if (name === "NotReadableError" || name === "TrackStartError" || name === "AbortError") {
    return new TrackerError(
      "BUSY",
      "The camera is busy. Close other apps or tabs that are using it, then try again.",
      error,
    );
  }
  if (name === "NotSupportedError") {
    return new TrackerError(
      "UNSUPPORTED",
      "The browser could not open the camera. Make sure camera access is allowed for this page, then try again.",
      error,
    );
  }
  if (name === "OverconstrainedError" || name === "ConstraintNotSatisfiedError") {
    return new TrackerError("UNSUPPORTED", "This camera does not support the requested settings.", error);
  }
  return new TrackerError("UNKNOWN", `The camera did not start${name ? ` (${name})` : ""}. Try again.`, error);
}

async function importFirst(urls) {
  let last;
  for (const url of urls) {
    try {
      return await import(url);
    } catch (error) {
      last = error;
    }
  }
  throw last ?? new Error("no sources");
}

async function fetchWithProgress(url, onProgress) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const total = Number(response.headers.get("content-length")) || 0;
  if (!response.body?.getReader) {
    const buffer = new Uint8Array(await response.arrayBuffer());
    onProgress?.(1);
    return buffer;
  }
  const reader = response.body.getReader();
  const chunks = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.length;
    if (total) onProgress?.(Math.min(1, received / total));
  }
  const out = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  onProgress?.(1);
  return out;
}

export class HandTracker {
  /**
   * @param video  the <video> element that shows the camera
   * @param hooks  { onResults(results, timeMs), onCameraLost(), onFault(message) }
   */
  constructor(video, hooks = {}) {
    this.video = video;
    this.hooks = hooks;
    this.landmarker = null;
    this.vision = null;
    this.bundle = null;
    this.delegate = null;
    this.modelBytes = null;
    this.modelPromise = null;
    this.stream = null;
    this.active = false;
    this.handle = null;
    this.usesFrameCallback = typeof video.requestVideoFrameCallback === "function";
    this.lastVideoTime = -1;
    this.lastTs = 0;
    this.failures = 0;
    this.rebuilding = false;
    this.stats = { fps: 0, inferMs: 0, processMs: 0 };
    this.frames = 0;
    this.windowStart = 0;
  }

  /* ------------------------------ model ------------------------------ */

  loadModel(onProgress) {
    if (this.landmarker) return Promise.resolve({ delegate: this.delegate });
    if (!this.modelPromise) {
      this.modelPromise = this.createModel(onProgress).catch((error) => {
        this.modelPromise = null;
        throw error;
      });
    }
    return this.modelPromise;
  }

  async createModel(onProgress) {
    if (!this.bundle) {
      try {
        this.bundle = await importFirst(BUNDLES);
      } catch (cause) {
        throw new TrackerError(
          "MODEL_BUNDLE",
          "Could not load the hand tracking library. Check your internet connection and try again.",
          cause,
        );
      }
    }
    if (!this.vision) {
      let last;
      for (const base of WASM_BASES) {
        try {
          this.vision = await this.bundle.FilesetResolver.forVisionTasks(base);
          break;
        } catch (error) {
          last = error;
        }
      }
      if (!this.vision) {
        throw new TrackerError(
          "MODEL_BUNDLE",
          "Could not load the hand tracking engine. Check your internet connection and try again.",
          last,
        );
      }
    }
    if (!this.modelBytes) {
      try {
        this.modelBytes = await fetchWithProgress(MODEL_URL, onProgress);
      } catch (cause) {
        throw new TrackerError(
          "MODEL_FETCH",
          "Could not download the hand model. Check your internet connection and try again.",
          cause,
        );
      }
    }
    try {
      await this.buildLandmarker("GPU");
    } catch {
      try {
        await this.buildLandmarker("CPU");
      } catch (cause) {
        throw new TrackerError("MODEL_INIT", "Hand tracking could not start on this device.", cause);
      }
    }
    return { delegate: this.delegate };
  }

  async buildLandmarker(delegate) {
    const { HandLandmarker } = this.bundle;
    const next = await HandLandmarker.createFromOptions(this.vision, {
      baseOptions: { modelAssetBuffer: this.modelBytes, delegate },
      runningMode: "VIDEO",
      numHands: 2,
      minHandDetectionConfidence: 0.5,
      minHandPresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
    });
    this.landmarker?.close?.();
    this.landmarker = next;
    this.delegate = delegate;
    this.failures = 0;
  }

  /* ------------------------------ camera ------------------------------ */

  /** The browser's camera PermissionStatus, or null where it cannot be queried. */
  static async permissionState() {
    try {
      const status = await navigator.permissions.query({ name: "camera" });
      return status;
    } catch {
      return null;
    }
  }

  async startCamera() {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new TrackerError(
        window.isSecureContext ? "NO_API" : "INSECURE",
        window.isSecureContext
          ? "This browser cannot access a camera. Try a current Chrome, Edge, Firefox or Safari."
          : "The camera only works on https or http://localhost. Open this page from a local server (see the README) or an https address.",
      );
    }
    this.stopCamera();

    const ideal = {
      width: { ideal: 640 },
      height: { ideal: 480 },
      frameRate: { ideal: 30, max: 30 },
    };
    const attempts = [{ video: { facingMode: "user", ...ideal } }, { video: true }];

    let stream = null;
    let failure = null;
    for (const constraints of attempts) {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: false, ...constraints });
        break;
      } catch (error) {
        failure = error;
        const name = error?.name;
        // Only constraint problems are worth retrying with looser settings.
        if (name !== "OverconstrainedError" && name !== "ConstraintNotSatisfiedError" && name !== "TypeError") {
          break;
        }
      }
    }
    if (!stream) throw describeCameraError(failure);

    this.stream = stream;
    const [track] = stream.getVideoTracks();
    track?.addEventListener("ended", () => {
      if (this.stream === stream) this.hooks.onCameraLost?.();
    });

    this.video.srcObject = stream;
    try {
      await this.video.play();
    } catch (error) {
      if (error?.name !== "AbortError") {
        this.stopCamera();
        throw describeCameraError(error);
      }
    }
    await this.waitForFrames();
    const settings = track?.getSettings?.() ?? {};
    return {
      label: track?.label ?? "",
      width: this.video.videoWidth,
      height: this.video.videoHeight,
      frameRate: settings.frameRate ?? null,
    };
  }

  waitForFrames() {
    const video = this.video;
    if (video.readyState >= 2 && video.videoWidth) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        cleanup();
        this.stopCamera();
        reject(
          new TrackerError(
            "TIMEOUT",
            "The camera opened but sent no picture. Unplug and reconnect it, then try again.",
          ),
        );
      }, METADATA_TIMEOUT_MS);
      const check = () => {
        if (video.readyState >= 2 && video.videoWidth) {
          cleanup();
          resolve();
        }
      };
      const cleanup = () => {
        clearTimeout(timer);
        video.removeEventListener("loadeddata", check);
        video.removeEventListener("loadedmetadata", check);
        video.removeEventListener("playing", check);
      };
      video.addEventListener("loadeddata", check);
      video.addEventListener("loadedmetadata", check);
      video.addEventListener("playing", check);
    });
  }

  stopCamera() {
    this.stop();
    const stream = this.stream;
    this.stream = null;
    if (stream) for (const track of stream.getTracks()) track.stop();
    this.video.srcObject = null;
  }

  get hasCamera() {
    return Boolean(this.stream);
  }

  /* ------------------------------ loop ------------------------------ */

  start() {
    if (this.active || !this.landmarker || !this.stream) return;
    this.active = true;
    this.failures = 0;
    this.lastVideoTime = -1;
    this.frames = 0;
    this.windowStart = performance.now();
    this.schedule();
  }

  stop() {
    this.active = false;
    if (this.handle != null) {
      if (this.usesFrameCallback) this.video.cancelVideoFrameCallback?.(this.handle);
      else cancelAnimationFrame(this.handle);
      this.handle = null;
    }
    this.stats.fps = 0;
    this.stats.processMs = 0;
    this.stats.inferMs = 0;
  }

  schedule() {
    if (!this.active) return;
    this.handle = this.usesFrameCallback
      ? this.video.requestVideoFrameCallback(() => this.tick())
      : requestAnimationFrame(() => this.tick());
  }

  tick() {
    if (!this.active) return;
    this.schedule();
    const video = this.video;
    if (this.rebuilding || video.readyState < 2 || !video.videoWidth) return;
    if (!this.usesFrameCallback) {
      if (video.currentTime === this.lastVideoTime) return;
      this.lastVideoTime = video.currentTime;
    }

    const t0 = performance.now();
    const ts = Math.max(t0, this.lastTs + 1);
    this.lastTs = ts;
    let results;
    try {
      results = this.landmarker.detectForVideo(video, ts);
      this.failures = 0;
    } catch (error) {
      this.failures += 1;
      console.error("Hand tracking error", error);
      this.recover();
      return;
    }

    const t1 = performance.now();
    this.stats.inferMs = this.stats.inferMs ? this.stats.inferMs * 0.9 + (t1 - t0) * 0.1 : t1 - t0;
    this.frames += 1;
    if (t1 - this.windowStart >= 1000) {
      this.stats.fps = Math.round((this.frames * 1000) / (t1 - this.windowStart));
      this.frames = 0;
      this.windowStart = t1;
    }
    this.hooks.onResults?.(results, ts);
    // Whole-frame processing time: detection, gesture logic, audio trigger and drawing.
    const total = performance.now() - t0;
    this.stats.processMs = this.stats.processMs ? this.stats.processMs * 0.9 + total * 0.1 : total;
  }

  /** After repeated failures on the GPU, rebuild on the CPU. After more, give up loudly. */
  recover() {
    if (this.failures >= 3 && this.delegate === "GPU" && !this.rebuilding) {
      this.rebuilding = true;
      this.buildLandmarker("CPU")
        .catch((error) => {
          console.error(error);
          this.stop();
          this.hooks.onFault?.("Hand tracking stopped working. Reload the page to try again.");
        })
        .finally(() => {
          this.rebuilding = false;
        });
      return;
    }
    if (this.failures >= 12) {
      this.stop();
      this.hooks.onFault?.("Hand tracking stopped working. Reload the page to try again.");
    }
  }
}
