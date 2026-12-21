/**
 * A kinematic hand for testing gesture detection. It is a model, not MediaPipe
 * output: real bone lengths, joint flexion for each finger, a thumb that is
 * either held out or tucked, then a random 3D rotation and landmark noise.
 * Frame is 640x480. Landmark indices follow MediaPipe Hands.
 */
export const W = 640;
export const H = 480;

export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const deg = (d) => (d * Math.PI) / 180;
const FINGER = {
  index: { base: [2.6, 9.0], lens: [4.4, 2.5, 2.1], splay: 3, first: 5 },
  middle: { base: [0.7, 9.5], lens: [4.9, 3.0, 2.3], splay: 0, first: 9 },
  ring: { base: [-1.2, 9.0], lens: [4.5, 2.8, 2.2], splay: -3, first: 13 },
  little: { base: [-3.0, 7.8], lens: [3.6, 2.0, 1.9], splay: -8, first: 17 },
};

const norm = (v) => {
  const n = Math.hypot(...v) || 1;
  return v.map((x) => x / n);
};
const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];

function rotate(p, yaw, pitch, roll) {
  let [x, y, z] = p;
  // yaw about y
  [x, z] = [x * Math.cos(yaw) + z * Math.sin(yaw), -x * Math.sin(yaw) + z * Math.cos(yaw)];
  // pitch about x
  [y, z] = [y * Math.cos(pitch) - z * Math.sin(pitch), y * Math.sin(pitch) + z * Math.cos(pitch)];
  // roll about z (in the image plane)
  [x, y] = [x * Math.cos(roll) - y * Math.sin(roll), x * Math.sin(roll) + y * Math.cos(roll)];
  return [x, y, z];
}

/**
 * @param hand   "Right" or "Left" (player's hand). Palm faces the camera.
 * @param fingers  array of extended finger names
 * @param opt    { seed, yaw, pitch, roll (degrees), scale (px per cm), cx, cy, noise, noiseZ, thumbStyle }
 */
export function makeHand(hand, fingers, opt = {}) {
  const r = rng(opt.poseSeed ?? opt.seed ?? 1); // pose choices
  const rn = rng((opt.seed ?? 1) + 977); // landmark noise
  const between = (a, b) => a + (b - a) * r();
  const sign = hand === "Right" ? 1 : -1; // thumb is on +x for a right hand in a raw frame
  const pts = Array.from({ length: 21 }, () => [0, 0, 0]);
  const ext = new Set(fingers);

  for (const [name, f] of Object.entries(FINGER)) {
    const open = ext.has(name);
    const openFlex = [between(-5, 15), between(0, 20), between(0, 20)];
    const foldFlex = [between(60, 95), between(75, 110), between(30, 70)];
    const curl = opt.curl?.[name]; // 0 open ... 1 folded, for in-between poses
    const flex =
      curl != null ? openFlex.map((o, i) => o + (foldFlex[i] - o) * curl) : open ? openFlex : foldFlex;
    let p = [f.base[0] * sign, f.base[1], 0];
    pts[f.first] = p;
    let theta = 0;
    const splay = deg(f.splay) * sign;
    for (let j = 0; j < 3; j += 1) {
      theta += deg(flex[j]);
      let d = [0, Math.cos(theta), Math.sin(theta)];
      d = [d[0] * Math.cos(splay) - d[1] * Math.sin(splay), d[0] * Math.sin(splay) + d[1] * Math.cos(splay), d[2]];
      p = add(p, d, f.lens[j]);
      pts[f.first + 1 + j] = p;
    }
  }

  // Thumb
  const cmc = [1.8 * sign, 1.5, 0.6];
  pts[1] = cmc;
  const lens = [3.6, 3.1, 2.6];
  let dirs;
  if (ext.has("thumb")) {
    const a = deg(between(50, 80));
    const bend = deg(between(0, 15));
    dirs = [
      [Math.sin(a) * sign, Math.cos(a), 0.25],
      [Math.sin(a - bend) * sign, Math.cos(a - bend), 0.15 + 0.1 * r()],
      [Math.sin(a - 2 * bend) * sign, Math.cos(a - 2 * bend), 0.2 + 0.2 * r()],
    ];
  } else if ((opt.thumbStyle ?? (r() < 0.5 ? "along" : "across")) === "along") {
    const a = deg(between(0, 25)); // held against the side of the hand
    dirs = [
      [Math.sin(a) * sign, Math.cos(a), 0.2],
      [Math.sin(a) * sign * 0.5, 1, 0.15],
      [-0.1 * sign, 1, 0.1 + 0.2 * r()],
    ];
  } else {
    // tucked across the palm
    dirs = [
      [0.0, 0.9, 0.4],
      [-0.8 * sign, 0.45, 0.35],
      [-0.9 * sign, 0.1 + 0.2 * r(), 0.25],
    ];
  }
  let p = cmc;
  for (let j = 0; j < 3; j += 1) {
    p = add(p, norm(dirs[j]), lens[j]);
    pts[2 + j] = p;
  }

  // Place in the frame
  const yaw = deg(opt.yaw ?? between(-35, 35));
  const pitch = deg(opt.pitch ?? between(-30, 30));
  const roll = deg(opt.roll ?? between(-30, 30));
  const scale = opt.scale ?? between(9, 18);
  const cx = opt.cx ?? 0.5;
  const cy = opt.cy ?? 0.65;
  const noise = opt.noise ?? 0.003;
  const noiseZ = opt.noiseZ ?? 0.012;
  const gauss = () => Math.sqrt(-2 * Math.log(1 - rn())) * Math.cos(2 * Math.PI * rn());

  return pts.map((q) => {
    const [x, y, z] = rotate(q, yaw, pitch, roll);
    return {
      x: cx + (x * scale) / W + gauss() * noise,
      y: cy - (y * scale) / H + gauss() * noise,
      z: -(z * scale) / W + gauss() * noiseZ,
    };
  });
}

/** MediaPipe-shaped result for a list of {lm, label} where label is the model's label. */
export function result(hands) {
  return {
    landmarks: hands.map((h) => h.lm),
    handedness: hands.map((h) => [{ categoryName: h.label, score: 0.95 }]),
  };
}
