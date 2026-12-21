import { FINGERS, chordFor } from "./chords.js";

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/* ------------------------------------------------------------------ */
/* Finger state from landmarks                                         */
/* ------------------------------------------------------------------ */

const CHAINS = {
  index: [5, 6, 7, 8],
  middle: [9, 10, 11, 12],
  ring: [13, 14, 15, 16],
  little: [17, 18, 19, 20],
};

/** Thresholds, tuned against a kinematic hand model in tests/gestures.test.js. */
export const T = {
  // tip-to-wrist distance divided by knuckle-to-wrist distance
  ratioFolded: 1.2,
  ratioOpen: 1.7,
  // mean cosine of the two bend angles. 1 is a straight finger.
  straightFolded: 0.4,
  straightOpen: 0.85,
  // thumb tip to index knuckle, divided by hand size (rejects a thumb held against the side)
  thumbFolded: 0.45,
  thumbOpen: 0.8,
  // thumb tip to little-finger knuckle, divided by hand size (rejects a thumb tucked across the palm)
  thumbAcrossFolded: 1.05,
  thumbAcrossOpen: 1.3,
  // depth (z) is the noisiest landmark coordinate, so it counts for less in distances
  zThumb: 1, // the thumb needs depth to tell "out" from "tucked across the palm"
  zFinger: 0.5,
  // smoothed score needed to switch state (hysteresis)
  on: 0.7,
  off: 0.3,
  // time constant of the score smoothing, in ms
  smoothMs: 50,
};

function point(lm, i, w, h, zWeight = 1) {
  const p = lm[i];
  // MediaPipe's z uses roughly the same scale as x.
  return { x: p.x * w, y: p.y * h, z: (p.z ?? 0) * w * zWeight };
}

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

function cosAt(a, b, c) {
  const ux = b.x - a.x;
  const uy = b.y - a.y;
  const uz = b.z - a.z;
  const vx = c.x - b.x;
  const vy = c.y - b.y;
  const vz = c.z - b.z;
  const n = Math.hypot(ux, uy, uz) * Math.hypot(vx, vy, vz);
  return n === 0 ? 1 : (ux * vx + uy * vy + uz * vz) / n;
}

const ramp = (v, lo, hi) => clamp((v - lo) / (hi - lo), 0, 1);

/** Hand size in pixels: mean of palm width and wrist to middle knuckle. */
export function handSize(lm, w, h) {
  const p = (i) => point(lm, i, w, h);
  return (dist(p(5), p(17)) + dist(p(0), p(9))) / 2;
}

/**
 * How extended each finger is, 0 (folded) to 1 (extended), from landmark
 * geometry only. Distances and angles are measured in 3D so a hand that is
 * tilted or rotated still reads correctly.
 */
export function fingerScores(lm, w, h) {
  const p = (i) => point(lm, i, w, h, T.zFinger);
  const q = (i) => point(lm, i, w, h, T.zThumb);
  const wrist = p(0);
  const size = handSize(lm, w, h);
  const out = {};
  if (size < 1) {
    for (const f of FINGERS) out[f] = 0;
    return out;
  }

  for (const [name, [mcp, pip, dip, tip]] of Object.entries(CHAINS)) {
    const reach = dist(p(tip), wrist) / Math.max(1e-6, dist(p(mcp), wrist));
    const straight = (cosAt(p(mcp), p(pip), p(dip)) + cosAt(p(pip), p(dip), p(tip))) / 2;
    out[name] =
      0.5 * ramp(reach, T.ratioFolded, T.ratioOpen) +
      0.5 * ramp(straight, T.straightFolded, T.straightOpen);
  }

  // The thumb is "out" when its tip is held away from the palm, and "in" when
  // it lies against the side of the hand or across the palm. It must be clear
  // of both the index knuckle and the little-finger knuckle to count as out.
  const thumbSize = (dist(q(5), q(17)) + dist(q(0), q(9))) / 2;
  out.thumb = Math.min(
    ramp(dist(q(4), q(5)) / thumbSize, T.thumbFolded, T.thumbOpen),
    ramp(dist(q(4), q(17)) / thumbSize, T.thumbAcrossFolded, T.thumbAcrossOpen),
  );
  return out;
}

/** Smooths scores over time and turns them into on/off with hysteresis. */
export class FingerState {
  constructor() {
    this.reset();
  }

  reset() {
    this.smooth = null;
    this.state = Object.fromEntries(FINGERS.map((f) => [f, false]));
    this.last = null;
  }

  /** @returns the set of extended fingers as a bit mask */
  update(scores, now) {
    if (!this.smooth) {
      this.smooth = { ...scores };
      for (const f of FINGERS) this.state[f] = scores[f] >= 0.5;
    } else {
      const dt = Math.max(1, now - this.last);
      const alpha = 1 - Math.exp(-dt / T.smoothMs); // same feel at any frame rate
      for (const f of FINGERS) {
        this.smooth[f] += (scores[f] - this.smooth[f]) * alpha;
        if (this.smooth[f] >= T.on) this.state[f] = true;
        else if (this.smooth[f] <= T.off) this.state[f] = false;
      }
    }
    this.last = now;
    let mask = 0;
    FINGERS.forEach((f, i) => {
      if (this.state[f]) mask |= 1 << i;
    });
    return mask;
  }
}

/* ------------------------------------------------------------------ */
/* Trigger: one chord per deliberate gesture                           */
/* ------------------------------------------------------------------ */

/** A combination must hold this long, over this many frames, before it counts. */
export const DWELL_MS = 120;
export const MIN_FRAMES = 3;
/** Shortest time between two chords from the same hand. */
export const MIN_GAP_MS = 180;
/** Changing from one chord straight to another asks for a little longer than starting from rest. */
export const SWITCH = { dwellMs: 200 };

/**
 * Turns the stream of finger masks into chord triggers.
 * A chord fires once when its combination becomes stable. Holding it does not
 * repeat it, a jittering finger cannot re-fire it, and passing through other
 * combinations on the way to the next gesture is ignored unless they hold.
 */
export class ChordTrigger {
  constructor(hand) {
    this.hand = hand;
    this.reset();
  }

  reset() {
    this.candidate = -1;
    this.since = 0;
    this.frames = 0;
    this.active = null;
    this.lastTrigger = -Infinity;
  }

  update(mask, now) {
    if (mask !== this.candidate) {
      this.candidate = mask;
      this.since = now;
      this.frames = 1;
    } else {
      this.frames += 1;
    }
    const chord = chordFor(this.hand, mask);
    // Starting from rest is quick. Jumping straight from one chord to another needs a steadier hold.
    const needed = this.active && chord && chord !== this.active ? Math.max(DWELL_MS, SWITCH.dwellMs) : DWELL_MS;
    const stable = this.frames >= MIN_FRAMES && now - this.since >= needed;
    let trigger = null;
    if (stable) {
      if (!chord) {
        this.active = null; // a stable pause or an unmapped shape re-arms the hand
      } else if (this.active !== chord && now - this.lastTrigger >= MIN_GAP_MS) {
        trigger = chord;
        this.active = chord;
        this.lastTrigger = now;
      }
    }
    return { trigger, active: this.active, live: chord };
  }
}

/** One hand: landmarks in, finger state and chord triggers out. */
export class HandGesture {
  constructor(hand) {
    this.hand = hand;
    this.fingers = new FingerState();
    this.trigger = new ChordTrigger(hand);
    this.scores = null;
    this.mask = 0;
  }

  reset() {
    this.fingers.reset();
    this.trigger.reset();
    this.scores = null;
    this.mask = 0;
  }

  update(landmarks, width, height, now) {
    this.scores = fingerScores(landmarks, width, height);
    this.mask = this.fingers.update(this.scores, now);
    return { mask: this.mask, scores: this.scores, ...this.trigger.update(this.mask, now) };
  }
}

/* ------------------------------------------------------------------ */
/* Which hand is which                                                 */
/* ------------------------------------------------------------------ */

const opposite = (side) => (side === "Left" ? "Right" : "Left");
const FRESH_MS = 450;

function palmCenter(lm) {
  return {
    x: (lm[0].x + lm[5].x + lm[17].x) / 3,
    y: (lm[0].y + lm[5].y + lm[17].y) / 3,
  };
}

/**
 * Decides which detected hand is the player's left and which is the right.
 *
 * MediaPipe labels hands as if the image were a mirrored selfie. The app feeds
 * it the raw camera frame, so the labels are swapped. Labels also wobble, so
 * the decision combines the label, where each hand was a moment ago, and where
 * it sits in the frame. With the hands apart, position wins. When they come
 * together, tracking continuity and then the label take over.
 */
export class HandAssigner {
  constructor() {
    this.prev = { Left: null, Right: null };
  }

  reset() {
    this.prev = { Left: null, Right: null };
  }

  /** In a raw frame the player's right hand is the one with the smaller x. */
  static sideFromLabel(label) {
    if (label !== "Left" && label !== "Right") return null;
    return opposite(label);
  }

  fresh(side, now) {
    const p = this.prev[side];
    return p && now - p.t < FRESH_MS ? p : null;
  }

  cost(hand, side, now) {
    const p = this.fresh(side, now);
    let c = p ? Math.hypot(hand.x - p.x, hand.y - p.y) : 0.15;
    if (hand.side && hand.side !== side) c += 0.1;
    return c;
  }

  /** @returns {{Left: Array|null, Right: Array|null}} landmarks per player hand */
  assign(results, now) {
    const lists = results?.landmarks ?? [];
    const hands = [];
    for (let i = 0; i < Math.min(2, lists.length); i += 1) {
      const lm = lists[i];
      if (!lm || lm.length < 21) continue;
      const c = palmCenter(lm);
      hands.push({
        lm,
        x: c.x,
        y: c.y,
        side: HandAssigner.sideFromLabel(results.handedness?.[i]?.[0]?.categoryName),
      });
    }

    const out = { Left: null, Right: null };
    if (hands.length === 2) {
      const [a, b] = hands;
      const gap = Math.abs(a.x - b.x);
      // The player's left hand has the larger x in a raw frame.
      const penalty = (left, right) => (left.x > right.x ? 0 : 0.25 * clamp(gap / 0.2, 0, 1));
      const one = this.cost(a, "Left", now) + this.cost(b, "Right", now) + penalty(a, b);
      const two = this.cost(b, "Left", now) + this.cost(a, "Right", now) + penalty(b, a);
      const [left, right] = one <= two ? [a, b] : [b, a];
      out.Left = left;
      out.Right = right;
    } else if (hands.length === 1) {
      const [h] = hands;
      const expected = h.x < 0.5 ? "Right" : "Left";
      const l = this.cost(h, "Left", now) + (expected === "Left" ? 0 : 0.04);
      const r = this.cost(h, "Right", now) + (expected === "Right" ? 0 : 0.04);
      out[l <= r ? "Left" : "Right"] = h;
    }

    for (const side of ["Left", "Right"]) {
      const h = out[side];
      if (h) this.prev[side] = { x: h.x, y: h.y, t: now };
    }
    return { Left: out.Left?.lm ?? null, Right: out.Right?.lm ?? null };
  }
}
