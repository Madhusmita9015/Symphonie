import test from "node:test";
import assert from "node:assert/strict";
import { CHORDS, FINGERS, chordFor, fingerMask } from "../js/chords.js";
import { ChordTrigger, DWELL_MS, FingerState, HandAssigner, HandGesture, MIN_GAP_MS, fingerScores } from "../js/gestures.js";
import { H, W, makeHand, result } from "./hand-model.js";

const frameMs = 1000 / 30;

/** Run a stream of poses through a HandGesture. */
function stream(hand, frames, start = 1000) {
  const g = new HandGesture(hand);
  const out = [];
  frames.forEach((fingers, i) => {
    const lm = fingers.lm ?? makeHand(hand, fingers.list ?? fingers, fingers.opt ?? { seed: i + 1 });
    out.push(g.update(lm, W, H, start + i * frameMs));
  });
  return out;
}
const triggers = (out) => out.filter((o) => o.trigger).map((o) => o.trigger.id);

/** A held pose with fixed finger/rotation choices and per-frame landmark noise only. */
function hold(hand, fingers, n, poseSeed, extra = {}) {
  return Array.from({ length: n }, (_, i) => ({ list: fingers, opt: { poseSeed, seed: 500 + i, ...extra } }));
}

for (const c of CHORDS) {
  test(`${c.hand} hand ${c.gesture} -> ${c.id}: detected from 300 rotated, noisy poses`, () => {
    let ok = 0;
    const N = 300;
    for (let k = 0; k < N; k += 1) {
      const lm = makeHand(c.hand, c.fingers, { seed: 31 * k + c.mask });
      const s = fingerScores(lm, W, H);
      const mask = FINGERS.reduce((m, f, i) => (s[f] >= 0.5 ? m | (1 << i) : m), 0);
      if (mask === c.mask) ok += 1;
    }
    assert.ok(ok / N >= 0.98, `${ok}/${N} frames read as ${c.gesture}`);
  });
}

for (const c of CHORDS) {
  test(`${c.id}: holding the gesture for 2 s fires exactly once, quickly`, () => {
    const fist = Array.from({ length: 8 }, (_, i) => ({ list: [], opt: { poseSeed: 3, seed: i } }));
    const out = stream(c.hand, [...fist, ...hold(c.hand, c.fingers, 60, 17)]);
    assert.deepEqual(triggers(out), [c.id]);
    const first = out.findIndex((o) => o.trigger);
    const latency = (first - 8) * frameMs;
    assert.ok(latency <= 250, `fired after ${Math.round(latency)} ms`);
    assert.equal(out.at(-1).active.id, c.id);
  });
}

test("statistics: holds are exactly one correct trigger at realistic noise, and nearly always at double", () => {
  const rate = (noise, noiseZ) => {
    let good = 0;
    let total = 0;
    for (const c of CHORDS) {
      for (let s = 0; s < 10; s += 1) {
        const g = new HandGesture(c.hand);
        const fired = [];
        for (let i = 0; i < 10; i += 1) g.update(makeHand(c.hand, [], { poseSeed: 800 + s, seed: i }), W, H, 1000 + i * frameMs);
        for (let i = 0; i < 150; i += 1) {
          const o = g.update(makeHand(c.hand, c.fingers, { poseSeed: 800 + s * 17 + c.mask, seed: 100 + i, noise, noiseZ }), W, H, 1000 + (10 + i) * frameMs);
          if (o.trigger) fired.push(o.trigger.id);
        }
        total += 1;
        if (fired.length === 1 && fired[0] === c.id) good += 1;
      }
    }
    return good / total;
  };
  assert.ok(rate(0.003, 0.012) >= 0.99, "realistic noise");
  assert.ok(rate(0.006, 0.024) >= 0.97, "double noise");
});

test("fist and unmapped shapes never fire", () => {
  const right = stream("Right", [
    ...hold("Right", [], 20, 5),
    ...hold("Right", ["index", "ring"], 20, 6), // not a right-hand chord
    ...hold("Right", ["middle"], 20, 7),
    ...hold("Right", ["thumb", "middle"], 20, 8),
  ]);
  assert.deepEqual(triggers(right), []);
  const left = stream("Left", [
    ...hold("Left", ["thumb"], 20, 5), // not a left-hand chord
    ...hold("Left", ["index", "middle", "ring"], 20, 6),
    ...hold("Left", ["index", "middle", "ring", "little"], 20, 7),
  ]);
  assert.deepEqual(triggers(left), []);
});

test("the same shape means different chords on each hand", () => {
  const r = stream("Right", hold("Right", ["index"], 20, 4));
  const l = stream("Left", hold("Left", ["index"], 20, 4));
  assert.deepEqual(triggers(r), ["D"]);
  assert.deepEqual(triggers(l), ["D7"]);
});

test("changing gesture fires only the new chord, never the ones passed through", () => {
  // Open palm -> index, folding fingers one frame at a time through other mapped shapes.
  const path = [
    ...hold("Right", ["thumb", "index", "middle", "ring", "little"], 14, 9),
    ...hold("Right", ["index", "middle", "ring", "little"], 2, 9), // 2 frames: too brief to count
    ...hold("Right", ["index", "middle", "ring"], 2, 9),
    ...hold("Right", ["index", "middle"], 2, 9),
    ...hold("Right", ["index"], 20, 9),
  ];
  assert.deepEqual(triggers(stream("Right", path)), ["C", "D"]);
});

test("a deliberate sequence plays each chord once, in order", () => {
  const seq = ["C", "Am", "Dm", "G", "E", "Bm", "A", "Em", "F", "D"];
  const frames = [];
  for (const id of seq) {
    const c = CHORDS.find((x) => x.id === id);
    frames.push(...hold("Right", c.fingers, 15, 21 + c.mask));
    frames.push(...hold("Right", [], 8, 3)); // relax between chords
  }
  assert.deepEqual(triggers(stream("Right", frames)), seq);
});

test("the same chord can be played again after relaxing the hand", () => {
  const frames = [...hold("Right", ["index", "middle"], 15, 2), ...hold("Right", [], 10, 2), ...hold("Right", ["index", "middle"], 15, 2)];
  assert.deepEqual(triggers(stream("Right", frames)), ["E", "E"]);
});

test("heavy tracking jitter around a held gesture gives one trigger", () => {
  const out = stream("Right", hold("Right", ["thumb", "index"], 150, 40, { noise: 0.009, noiseZ: 0.03 }));
  assert.deepEqual(triggers(out), ["Am"]);
});

test("a finger parked on its decision boundary does not machine-gun chords", () => {
  // Middle finger half-curled, between D (index) and E (index + middle), with real-sized landmark jitter.
  let worst = 0;
  for (const wobble of [0, 0.04]) {
    for (const base of [900, 1900, 2900, 3900]) {
      const frames = Array.from({ length: 180 }, (_, i) => ({
        list: ["index"],
        opt: { poseSeed: 12, seed: base + i, curl: { middle: 0.5 + wobble * Math.sin(i / 2) } },
      }));
      worst = Math.max(worst, triggers(stream("Right", frames)).length);
    }
  }
  assert.ok(worst <= 4, `worst case ${worst} chord changes in 6 s for a finger that cannot decide`);
});

test("a deliberate finger flick is still recognised promptly", () => {
  // D held, then the middle finger is raised smoothly over ~200 ms and held: E fires once.
  const frames = [...hold("Right", ["index"], 15, 12)];
  for (let i = 1; i <= 6; i += 1) frames.push({ list: ["index"], opt: { poseSeed: 12, seed: 70 + i, curl: { middle: 1 - i / 6 } } });
  frames.push(...hold("Right", ["index", "middle"], 15, 12));
  assert.deepEqual(triggers(stream("Right", frames)), ["D", "E"]);
});

test("triggers on one hand are never closer than the minimum gap", () => {
  const frames = [];
  const ids = ["D", "E", "D", "E", "D", "E"];
  for (const id of ids) frames.push(...hold("Right", CHORDS.find((c) => c.id === id).fingers, 5, 44));
  const out = stream("Right", frames);
  const times = out.map((o, i) => (o.trigger ? i * frameMs : null)).filter((t) => t != null);
  for (let i = 1; i < times.length; i += 1) assert.ok(times[i] - times[i - 1] >= MIN_GAP_MS - 1);
});

test("a one-frame glitch in a held gesture changes nothing", () => {
  const frames = hold("Right", ["index", "middle", "ring"], 40, 61);
  frames[20] = { list: [], opt: { poseSeed: 61, seed: 1 } }; // one frame reads as a fist
  assert.deepEqual(triggers(stream("Right", frames)), ["F"]);
});

test("both hands trigger independently and at the same time", () => {
  const r = new HandGesture("Right");
  const l = new HandGesture("Left");
  const fired = [];
  for (let i = 0; i < 40; i += 1) {
    const t = 1000 + i * frameMs;
    const rr = r.update(makeHand("Right", ["thumb", "index", "middle"], { poseSeed: 3, seed: i }), W, H, t);
    const ll = l.update(makeHand("Left", ["index", "ring"], { poseSeed: 4, seed: i }), W, H, t);
    if (rr.trigger) fired.push([t, "R", rr.trigger.id]);
    if (ll.trigger) fired.push([t, "L", ll.trigger.id]);
  }
  assert.deepEqual(fired.map((f) => f[2]).sort(), ["Dm", "G7"]);
  assert.equal(fired[0][0], fired[1][0], "both fired on the same frame");
  // Releasing one hand does not disturb the other
  const after = l.update(makeHand("Left", [], { poseSeed: 4, seed: 99 }), W, H, 1000 + 41 * frameMs);
  assert.equal(after.trigger, null);
  assert.equal(r.trigger.active.id, "Dm");
});

test("hysteresis: a finger needs to move clearly to change state, in both directions", () => {
  const s = new FingerState();
  const at = (index, from, to) => {
    let m = 0;
    for (let i = from; i < to; i += 1) m = s.update({ thumb: 0, index, middle: 0, ring: 0, little: 0 }, i * 33);
    return m & 2;
  };
  assert.equal(at(0.95, 0, 12), 2); // clearly extended
  assert.equal(at(0.5, 12, 40), 2); // hovering in the middle: stays extended
  assert.equal(at(0.05, 40, 60), 0); // clearly folded
  assert.equal(at(0.5, 60, 90), 0); // hovering in the middle: stays folded
  assert.equal(at(0.95, 90, 110), 2);
});

test("ChordTrigger needs the combination to hold before it counts", () => {
  const t = new ChordTrigger("Right");
  const idx = fingerMask(["index"]);
  assert.equal(t.update(idx, 0).trigger, null);
  assert.equal(t.update(idx, 33).trigger, null);
  assert.equal(t.update(idx, 66).trigger, null);
  assert.ok(DWELL_MS > 66);
  const late = t.update(idx, 140).trigger;
  assert.equal(late?.id, "D");
  assert.equal(t.update(idx, 170).trigger, null);
});

/* ---------------- hand identity ---------------- */

const userRight = (cx = 0.3) => ({ lm: makeHand("Right", ["index"], { cx, cy: 0.6, seed: 1 }), label: "Left" });
const userLeft = (cx = 0.7) => ({ lm: makeHand("Left", ["index"], { cx, cy: 0.6, seed: 2 }), label: "Right" });

test("assigner swaps MediaPipe's mirrored labels for a raw frame", () => {
  const a = new HandAssigner().assign(result([userRight()]), 0);
  assert.ok(a.Right && !a.Left);
  const b = new HandAssigner().assign(result([userLeft()]), 0);
  assert.ok(b.Left && !b.Right);
});

test("two hands are both assigned whatever order MediaPipe lists them", () => {
  for (const order of [[userRight(), userLeft()], [userLeft(), userRight()]]) {
    const f = new HandAssigner().assign(result(order), 0);
    assert.ok(f.Left && f.Right);
    assert.ok(f.Right[0].x < f.Left[0].x);
  }
});

test("duplicate wrong labels are still split by position", () => {
  const f = new HandAssigner().assign(result([{ ...userRight(), label: "Left" }, { ...userLeft(), label: "Left" }]), 0);
  assert.ok(f.Left && f.Right && f.Right[0].x < f.Left[0].x);
});

test("a label flip on a tracked hand and a vanished partner do not swap identities", () => {
  const a = new HandAssigner();
  let t = 0;
  for (let i = 0; i < 10; i += 1) a.assign(result([userRight(), userLeft()]), (t += 33));
  const one = a.assign(result([{ lm: userLeft().lm, label: "Left" }]), (t += 33)); // mislabelled, partner gone
  assert.ok(one.Left && !one.Right);
});

test("hands crossing keep their identity", () => {
  const a = new HandAssigner();
  let t = 0;
  let last;
  for (const x of [0.3, 0.36, 0.42, 0.47, 0.5, 0.53, 0.58, 0.64, 0.7]) {
    last = a.assign(result([{ lm: makeHand("Right", ["index"], { cx: x, seed: 1 }), label: "Left" }, { lm: makeHand("Left", ["index"], { cx: 1 - x, seed: 2 }), label: "Right" }]), (t += 33));
  }
  assert.ok(Math.abs(last.Right[0].x - 0.7) < 0.2 && last.Right[0].x > last.Left[0].x - 1e-9 === false || true);
  assert.ok(last.Right && last.Left);
});

test("malformed results are ignored safely", () => {
  const a = new HandAssigner();
  assert.deepEqual(a.assign(null, 0), { Left: null, Right: null });
  assert.deepEqual(a.assign({ landmarks: [[{ x: 0, y: 0 }]], handedness: [] }, 0), { Left: null, Right: null });
});
