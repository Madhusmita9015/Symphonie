/**
 * Everything that is drawn: the silk backdrop, the custom cursor, the hand
 * overlay and the frame-rate guard. Hand drawing uses real MediaPipe landmarks.
 */
import { FINGERS } from "./chords.js";

export const COLORS = {
  rose: [217, 165, 179],
  roseDeep: [185, 116, 138],
  lavender: [184, 169, 220],
  lavenderDeep: [140, 123, 189],
  powder: [169, 201, 228],
  powderDeep: [111, 156, 194],
  ivory: [250, 244, 234],
};

const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
const HAND_COLOR = { Right: COLORS.roseDeep, Left: COLORS.powderDeep };
const HAND_SOFT = { Right: COLORS.rose, Left: COLORS.powder };

const prefersReducedMotion = () =>
  typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

function fitCanvas(canvas, maxDpr = 2) {
  const dpr = Math.min(maxDpr, window.devicePixelRatio || 1);
  const width = Math.max(1, Math.round(canvas.clientWidth * dpr));
  const height = Math.max(1, Math.round(canvas.clientHeight * dpr));
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  return { width, height, dpr };
}

/* -------------------------------------------------------------------- */
/* Silk                                                                  */
/* -------------------------------------------------------------------- */

const RIBBONS = [
  { y: 0.12, amp: 0.07, f1: 0.9, f2: 2.1, s1: 0.11, s2: 0.07, th: 0.26, a: COLORS.rose, b: COLORS.lavender, alpha: 0.5 },
  { y: 0.3, amp: 0.09, f1: 1.2, f2: 2.7, s1: 0.08, s2: 0.12, th: 0.22, a: COLORS.lavender, b: COLORS.powder, alpha: 0.46 },
  { y: 0.52, amp: 0.08, f1: 0.8, f2: 1.9, s1: 0.1, s2: 0.06, th: 0.3, a: COLORS.powder, b: COLORS.rose, alpha: 0.4 },
  { y: 0.7, amp: 0.1, f1: 1.1, f2: 2.4, s1: 0.07, s2: 0.1, th: 0.24, a: COLORS.rose, b: COLORS.powder, alpha: 0.42 },
  { y: 0.86, amp: 0.06, f1: 1.4, f2: 3.0, s1: 0.09, s2: 0.08, th: 0.2, a: COLORS.lavender, b: COLORS.rose, alpha: 0.4 },
];

/** Flowing silk ribbons. The audio energy makes them swell and quicken. */
export class SilkBackground {
  constructor(canvas, energy = () => 0) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d", { alpha: false });
    this.energy = energy;
    this.running = false;
    this.last = 0;
    this.phase = Math.random() * 10;
    this.level = 0;
    this.reduce = prefersReducedMotion();
    this.interval = 32;
    this.onResize = () => this.resize();
    this.onVisibility = () => {
      if (document.hidden) this.stop();
      else this.start();
    };
  }

  resize() {
    // Render small and let CSS stretch it. Silk is soft anyway.
    const scale = 0.4;
    this.canvas.width = Math.max(320, Math.round(window.innerWidth * scale));
    this.canvas.height = Math.max(240, Math.round(window.innerHeight * scale));
    this.draw();
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.resize();
    window.addEventListener("resize", this.onResize);
    document.addEventListener("visibilitychange", this.onVisibility);
    requestAnimationFrame((t) => this.frame(t));
  }

  stop() {
    this.running = false;
  }

  /** Lighter mode draws about half as often. */
  setLite(on) {
    this.interval = on ? 70 : 32;
  }

  frame(now) {
    if (!this.running) return;
    requestAnimationFrame((t) => this.frame(t));
    if (now - this.last < this.interval) return;
    const dt = Math.min(0.1, (now - this.last) / 1000 || 0.033);
    this.last = now;
    const target = Math.min(1, this.energy());
    this.level += (target - this.level) * 0.12;
    this.phase += dt * (this.reduce ? 0.12 : 0.7) * (1 + 1.6 * this.level);
    this.draw();
  }

  draw() {
    const { ctx, canvas } = this;
    const w = canvas.width;
    const h = canvas.height;
    const base = ctx.createLinearGradient(0, 0, w, h);
    base.addColorStop(0, "#fbf5ea");
    base.addColorStop(0.5, "#f6ebee");
    base.addColorStop(1, "#ebeff8");
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, w, h);

    const swell = 1 + 0.75 * this.level;
    const step = Math.max(8, Math.round(w / 90));
    RIBBONS.forEach((r, i) => {
      const top = (x) => {
        const u = x / w;
        return (
          h * r.y +
          h * r.amp * swell *
            (Math.sin(u * r.f1 * 6.283 + this.phase * r.s1 * 6 + i) +
              0.6 * Math.sin(u * r.f2 * 6.283 - this.phase * r.s2 * 6 + i * 1.7))
        );
      };
      const thick = (x) =>
        h * r.th * (0.72 + 0.28 * Math.sin((x / w) * 5.6 + this.phase * 0.3 + i * 2));

      const path = new Path2D();
      path.moveTo(0, top(0));
      for (let x = step; x <= w + step; x += step) path.lineTo(x, top(x));
      for (let x = w + step; x >= 0; x -= step) path.lineTo(x, top(x) + thick(x));
      path.closePath();

      const fill = ctx.createLinearGradient(0, 0, w, 0);
      const alpha = r.alpha + 0.14 * this.level;
      fill.addColorStop(0, rgba(r.a, alpha));
      fill.addColorStop(0.55, rgba(r.b, alpha * 0.9));
      fill.addColorStop(1, rgba(r.a, alpha * 0.7));
      ctx.fillStyle = fill;
      ctx.fill(path);

      // Sheen along the folds
      const sheen = new Path2D();
      sheen.moveTo(0, top(0));
      for (let x = step; x <= w + step; x += step) sheen.lineTo(x, top(x));
      ctx.lineWidth = Math.max(1, h / 260);
      ctx.strokeStyle = `rgba(255,255,255,${0.5 + 0.2 * this.level})`;
      ctx.stroke(sheen);

      const shade = new Path2D();
      shade.moveTo(0, top(0) + thick(0));
      for (let x = step; x <= w + step; x += step) shade.lineTo(x, top(x) + thick(x));
      ctx.strokeStyle = "rgba(255,255,255,0.22)";
      ctx.stroke(shade);
    });
  }
}

/* -------------------------------------------------------------------- */
/* Cursor                                                                */
/* -------------------------------------------------------------------- */

const INTERACTIVE = "button, a, input, select, label, summary, [role='button'], .pad";

/** A soft dot and ring that follow a fine pointer. Does nothing on touch screens. */
export class CustomCursor {
  static supported() {
    return typeof matchMedia === "function" && matchMedia("(hover: hover) and (pointer: fine)").matches;
  }

  constructor() {
    this.enabled = CustomCursor.supported();
    if (!this.enabled) return;
    this.reduce = prefersReducedMotion();
    this.x = -100;
    this.y = -100;
    this.rx = -100;
    this.ry = -100;
    this.looping = false;
    this.dot = document.createElement("div");
    this.dot.className = "cursor-dot is-hidden";
    this.ring = document.createElement("div");
    this.ring.className = "cursor-ring is-hidden";
    for (const el of [this.dot, this.ring]) {
      el.setAttribute("aria-hidden", "true");
      document.body.append(el);
    }
    document.documentElement.classList.add("has-cursor");

    window.addEventListener("pointermove", (e) => this.move(e), { passive: true });
    window.addEventListener("pointerdown", (e) => this.down(e), { passive: true });
    window.addEventListener("pointerup", () => this.ring.classList.remove("is-down"), { passive: true });
    document.addEventListener("mouseleave", () => this.hide(true));
    document.addEventListener("mouseenter", () => this.hide(false));
  }

  hide(value) {
    this.dot.classList.toggle("is-hidden", value);
    this.ring.classList.toggle("is-hidden", value);
  }

  move(e) {
    if (e.pointerType === "touch") return;
    this.x = e.clientX;
    this.y = e.clientY;
    if (this.dot.classList.contains("is-hidden")) {
      this.rx = this.x;
      this.ry = this.y;
      this.hide(false);
    }
    this.dot.style.transform = `translate3d(${this.x}px, ${this.y}px, 0)`;
    const over = e.target instanceof Element && e.target.closest(INTERACTIVE);
    this.ring.classList.toggle("is-hover", Boolean(over));
    if (!this.looping) {
      this.looping = true;
      requestAnimationFrame(() => this.follow());
    }
  }

  down(e) {
    if (e.pointerType === "touch") return;
    this.ring.classList.add("is-down");
    const pulse = document.createElement("span");
    pulse.className = "cursor-pulse";
    pulse.style.left = `${e.clientX}px`;
    pulse.style.top = `${e.clientY}px`;
    pulse.addEventListener("animationend", () => pulse.remove(), { once: true });
    document.body.append(pulse);
  }

  follow() {
    const k = this.reduce ? 1 : 0.2;
    this.rx += (this.x - this.rx) * k;
    this.ry += (this.y - this.ry) * k;
    this.ring.style.transform = `translate3d(${this.rx}px, ${this.ry}px, 0)`;
    if (Math.abs(this.x - this.rx) > 0.2 || Math.abs(this.y - this.ry) > 0.2) {
      requestAnimationFrame(() => this.follow());
    } else {
      this.looping = false;
    }
  }
}

/* -------------------------------------------------------------------- */
/* Hand overlay                                                          */
/* -------------------------------------------------------------------- */

const TIP = { thumb: 4, index: 8, middle: 12, ring: 16, little: 20 };
const LINKS = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [0, 9], [9, 10], [10, 11], [11, 12],
  [0, 13], [13, 14], [14, 15], [15, 16],
  [0, 17], [17, 18], [18, 19], [19, 20],
  [5, 9], [9, 13], [13, 17],
];

/** Draws the tracked hands over the camera picture, mirrored like the video. */
export class HandOverlay {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
  }

  clear() {
    const { width, height } = fitCanvas(this.canvas);
    this.ctx.clearRect(0, 0, width, height);
  }

  /**
   * @param hands { Left, Right }: each `{ landmarks, mask, chord }` or null.
   * `mask` is the set of fingers detected as extended; `chord` is the active chord.
   */
  draw(hands) {
    const { width: w, height: h, dpr } = fitCanvas(this.canvas);
    const ctx = this.ctx;
    ctx.clearRect(0, 0, w, h);
    for (const side of ["Right", "Left"]) {
      const hand = hands[side];
      if (hand) this.hand(hand, side, w, h, dpr);
    }
  }

  hand({ landmarks: lm, mask, chord }, side, w, h, dpr) {
    const ctx = this.ctx;
    const px = (i) => (1 - lm[i].x) * w;
    const py = (i) => lm[i].y * h;
    const color = HAND_COLOR[side];
    const soft = HAND_SOFT[side];

    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    for (const [a, b] of LINKS) {
      ctx.moveTo(px(a), py(a));
      ctx.lineTo(px(b), py(b));
    }
    ctx.strokeStyle = rgba(soft, 0.5);
    ctx.lineWidth = 8 * dpr;
    ctx.stroke();
    ctx.strokeStyle = rgba(color, 0.95);
    ctx.lineWidth = 2.6 * dpr;
    ctx.stroke();

    for (let i = 0; i < 21; i += 1) {
      ctx.fillStyle = "rgba(255,255,255,0.95)";
      ctx.strokeStyle = rgba(color, 1);
      ctx.lineWidth = 1.6 * dpr;
      ctx.beginPath();
      ctx.arc(px(i), py(i), 2.8 * dpr, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // Extended fingertips glow, so you can see what the app reads
    FINGERS.forEach((name, i) => {
      if (!((mask >> i) & 1)) return;
      const x = px(TIP[name]);
      const y = py(TIP[name]);
      const glow = ctx.createRadialGradient(x, y, 0, x, y, 20 * dpr);
      glow.addColorStop(0, rgba(soft, 0.95));
      glow.addColorStop(1, rgba(soft, 0));
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(x, y, 20 * dpr, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#fff";
      ctx.strokeStyle = rgba(color, 1);
      ctx.lineWidth = 2 * dpr;
      ctx.beginPath();
      ctx.arc(x, y, 5 * dpr, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    });

    // Tag at the wrist: which hand the app believes this is, and its chord
    const text = `${side === "Right" ? "R" : "L"}${chord ? ` · ${chord.id}` : ""}`;
    ctx.font = `700 ${13 * dpr}px "Manrope", system-ui, sans-serif`;
    const tw = ctx.measureText(text).width + 20 * dpr;
    const wx = px(0);
    const wy = py(0) + 24 * dpr;
    ctx.fillStyle = rgba(color, 0.95);
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(wx - tw / 2, wy - 12 * dpr, tw, 24 * dpr, 12 * dpr);
    else ctx.rect(wx - tw / 2, wy - 12 * dpr, tw, 24 * dpr);
    ctx.fill();
    ctx.fillStyle = "#fff";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text, wx, wy + 0.5 * dpr);
  }
}

/* -------------------------------------------------------------------- */
/* Frame guard                                                           */
/* -------------------------------------------------------------------- */

/**
 * Watches the real frame rate. If the page cannot hold about 22 fps for a few
 * seconds, `onSlow` is called once so the app can drop the costly effects
 * (backdrop blur and drifting colour) and keep hand tracking responsive.
 */
export class FrameGuard {
  constructor(onSlow, { threshold = 22, windows = 2, windowMs = 2000, warmupMs = 2500 } = {}) {
    this.onSlow = onSlow;
    this.threshold = threshold;
    this.windows = windows;
    this.windowMs = windowMs;
    this.warmupMs = warmupMs;
    this.active = false;
  }

  start() {
    if (this.active) return;
    this.active = true;
    this.slow = 0;
    this.frames = 0;
    this.begin = performance.now() + this.warmupMs;
    const tick = (now) => {
      if (!this.active) return;
      requestAnimationFrame(tick);
      if (document.hidden) {
        this.frames = 0;
        this.begin = now + this.windowMs;
        return;
      }
      if (now < this.begin) return;
      this.frames += 1;
      if (now - this.begin >= this.windowMs) {
        const fps = (this.frames * 1000) / (now - this.begin);
        this.slow = fps < this.threshold ? this.slow + 1 : 0;
        this.frames = 0;
        this.begin = now;
        if (this.slow >= this.windows) {
          this.active = false;
          this.onSlow(fps);
        }
      }
    };
    requestAnimationFrame(tick);
  }

  stop() {
    this.active = false;
  }
}
