import { startServer, launch, routes, AUDIO_TAP, watch, check, summary, sleep, seedLite } from "./harness.mjs";
import { makeHand, result } from "../hand-model.js";
import { CHORDS, midiFreq } from "../../js/chords.js";
const { server, port } = await startServer();
const browser = await launch({ fakeCamera: true });
const page = await browser.newPage(); const opts = { port, shim: true }; await routes(page, opts);
await page.evaluateOnNewDocument(AUDIO_TAP); await page.evaluateOnNewDocument(seedLite);
const problems = watch(page);
await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: "load" }); await sleep(500);

console.log("C. Camera start, real MediaPipe on real camera frames");
await page.click("#start");
await page.waitForFunction(() => document.querySelector("#gate").hidden, { timeout: 90000 }).catch(() => {});
check("gate closes when camera and hand model are ready", await page.evaluate(() => document.querySelector("#gate").hidden));
await page.waitForFunction(() => window.__realDetects >= 4, { timeout: 40000 }).catch(() => {});
await sleep(1500);
const m1 = await page.evaluate(() => ({ d: window.__realDetects, fps: document.querySelector("#m-fps").textContent, ms: document.querySelector("#m-ms").textContent, del: document.querySelector("#m-delegate").textContent, chip: document.querySelector("#chip-track").innerText, st: document.querySelector("#status").textContent, live: document.querySelector("#stage").classList.contains("live") }));
await sleep(4000);
const m2 = await page.evaluate(() => ({ d: window.__realDetects, fps: Number(document.querySelector("#m-fps").textContent), ms: parseFloat(document.querySelector("#m-ms").textContent) }));
const measured = (m2.d - m1.d) / 4;
check("FPS and processing time are numbers from the running tracker", Number.isFinite(m2.fps) && m2.fps > 0 && m2.ms > 0 && /^\d+ ms$|^\d+\.\d ms$/.test(m1.ms), JSON.stringify({ shown: m1, fpsNow: m2.fps, msNow: m2.ms }));
check("displayed FPS agrees with the detections actually performed", Math.abs(measured - m2.fps) <= Math.max(1.5, measured * 0.4), `performed ${measured.toFixed(2)}/s, displayed ${m2.fps}`);
check("processing time is plausible against real per-frame cost (>= 1 ms)", m2.ms >= 1, `${m2.ms} ms per frame`);
check("camera picture is live and status asks for hands", m1.live && /Hold a hand up/.test(m1.st), m1.st);
check("no hands in the picture: both readouts say so, nothing plays", await page.evaluate(() => document.querySelector("#right-gesture").textContent === "No hand" && document.querySelector("#left-gesture").textContent === "No hand" && window.__hammers.length === 0));

// ----- scripted gestures -----
const mp = (hs) => result(hs);
const rightHand = (fingers, o = {}) => ({ lm: makeHand("Right", fingers, { cx: 0.3, cy: 0.62, scale: 14, ...o }), label: "Left" }); // player's right: low x, mirrored label
const leftHand = (fingers, o = {}) => ({ lm: makeHand("Left", fingers, { cx: 0.7, cy: 0.62, scale: 14, ...o }), label: "Right" });
const PRE = 10;
/** frames: relaxed fist for PRE frames, then the gesture held, per-frame landmark noise */
const sequence = (build, hold, poseSeed, extra = {}) => {
  const fr = [];
  for (let i = 0; i < PRE; i++) fr.push(mp(build(null, { poseSeed, seed: 10 + i })));
  for (let i = 0; i < hold; i++) fr.push(mp(build("hold", { poseSeed, seed: 200 + i, ...extra })));
  return fr;
};
const play = async (frames, settleMs = 900) => {
  await page.evaluate((fr, pre) => { window.__reset(); window.__i = 0; window.__holdStart = null; window.__frames = fr; window.__script = () => { const i = window.__i++; if (i === pre) window.__holdStart = performance.now(); return window.__frames[Math.min(i, window.__frames.length - 1)]; }; document.querySelectorAll(".key.ring").forEach((k) => k.classList.remove("ring")); }, frames, PRE);
  await page.evaluate(() => window.__trackPeak());
  await page.waitForFunction((n) => window.__i >= n, { timeout: 90000 }, frames.length).catch(() => {});
  await sleep(settleMs);
  return page.evaluate(() => { window.__pkRun = false; return window.__pkMax; });
};
const state = (side) => page.evaluate((side) => {
  const q = (s) => document.querySelector(s);
  const palm = q(`#palm-${side} svg`);
  return {
    chord: q(`#${side.toLowerCase()}-chord`).textContent, gesture: q(`#${side.toLowerCase()}-gesture`).textContent,
    lit: [...palm.querySelectorAll(".finger.on")].map((f) => f.dataset.finger),
    tiles: [...document.querySelectorAll(`#tiles-${side} .tile.on`)].map((t) => t.dataset.chord),
    active: q(`#read-${side}`).classList.contains("active"),
  };
}, side);
const sounded = () => page.evaluate(() => ({ osc: window.__osc.map((o) => o.f), hammers: window.__hammers.length, rings: [...document.querySelectorAll(".key.ring")].map((k) => k.dataset.chord), lat: window.__hammers[0] ? window.__hammers[0].i : null }));
const fundamentalsOk = (osc, chord) => chord.notes.map(midiFreq).every((f) => osc.some((o) => Math.abs(o / f - Math.sqrt(1 + 0.00014)) < 0.0006));
const strayOsc = (osc, chords) => osc.filter((o) => !chords.some((c) => c.notes.map(midiFreq).some((f) => { for (let n = 1; n <= 7; n++) if (Math.abs(o / (f * n * Math.sqrt(1 + 0.00014 * n * n)) - 1) < 0.0008) return true; return false; })));

console.log("D. All 14 gestures: landmarks -> finger state -> chord -> audio -> UI");
const latencies = [];
let k = 0;
for (const chord of CHORDS) {
  k++;
  const build = chord.hand === "Right" ? (m, o) => [rightHand(m ? chord.fingers : [], o)] : (m, o) => [leftHand(m ? chord.fingers : [], o)];
  const peak = await play(sequence(build, 24, 100 + k));
  const side = chord.hand, st = await state(side), snd = await sounded();
  const other = await state(side === "Right" ? "Left" : "Right");
  const ok = st.chord === chord.name && st.gesture === chord.gesture && st.active
    && JSON.stringify([...st.lit].sort()) === JSON.stringify([...chord.fingers].sort())
    && st.tiles.length === 1 && st.tiles[0] === chord.id
    && snd.hammers === chord.notes.length && fundamentalsOk(snd.osc, chord) && strayOsc(snd.osc, [chord]).length === 0
    && snd.rings.includes(chord.id) && peak > 0.1 && peak < 0.99
    && other.chord === "—" && other.gesture === "No hand";
  if (snd.lat != null) latencies.push(snd.lat - PRE);
  check(`${chord.hand.padEnd(5)} ${chord.gesture.padEnd(30)} -> ${chord.name}`, ok, `readout="${st.chord}" / "${st.gesture}", palm lit [${st.lit}], tile ${st.tiles}, ${snd.hammers} voices, peak ${peak.toFixed(2)}, sound after ${snd.lat - PRE} frames`);
  if (!ok) console.log("     DETAIL", JSON.stringify({ st, snd: { ...snd, osc: snd.osc.length }, other }));
}
latencies.sort((a, b) => a - b);
const med = latencies[Math.floor(latencies.length / 2)];
check("chord sounds within 9 camera frames (0.3 s at 30 fps) of the gesture appearing", latencies.at(-1) <= 9, `median ${med} frames, worst ${latencies.at(-1)} frames = ${(med * 33.3).toFixed(0)} / ${(latencies.at(-1) * 33.3).toFixed(0)} ms at 30 fps`);

console.log("E. Both hands at once, independently");
const dm = CHORDS.find((c) => c.id === "Dm"), g7 = CHORDS.find((c) => c.id === "G7"), e7 = CHORDS.find((c) => c.id === "E7");
const both = (m, o) => [rightHand(m ? dm.fingers : [], { ...o, poseSeed: 7 }), leftHand(m ? g7.fingers : [], { ...o, poseSeed: 8 })];
const peakBoth = await play(sequence(both, 24, 7), 900);
let r = await state("Right"), l = await state("Left"), snd = await sounded();
check("right Dm and left G7 detected together", r.chord === "D Minor" && l.chord === "G7" && JSON.stringify(r.lit.sort()) === JSON.stringify(["index", "middle", "thumb"]) && JSON.stringify(l.lit.sort()) === JSON.stringify(["index", "ring"]), `${r.chord} + ${l.chord}`);
check("both chords sounded exactly once (4 + 5 voices) with only their own notes", snd.hammers === 9 && fundamentalsOk(snd.osc, dm) && fundamentalsOk(snd.osc, g7) && strayOsc(snd.osc, [dm, g7]).length === 0, `${snd.hammers} voices`);
const sameTime = await page.evaluate(() => { const t = [...new Set(window.__hammers.map((h) => h.now.toFixed(3)))]; return t.length; });
check("both started in the same frame (simultaneous)", sameTime <= 3, `${sameTime} distinct start batches`);
check("two chords at once never clip", peakBoth < 0.99 && peakBoth > 0.15, `peak ${peakBoth.toFixed(2)}`);
check("each key lit on the soundboard", snd.rings.includes("Dm") && snd.rings.includes("G7"), snd.rings.join(","));

// change only the left hand: the right hand must not retrigger
await page.evaluate(() => window.__reset());
const move = [];
for (let i = 0; i < 12; i++) move.push(mp([rightHand(dm.fingers, { poseSeed: 7, seed: 300 + i }), leftHand(g7.fingers, { poseSeed: 8, seed: 300 + i })]));
for (let i = 0; i < 6; i++) move.push(mp([rightHand(dm.fingers, { poseSeed: 7, seed: 320 + i }), leftHand([], { poseSeed: 8, seed: 320 + i })]));
for (let i = 0; i < 24; i++) move.push(mp([rightHand(dm.fingers, { poseSeed: 7, seed: 340 + i }), leftHand(e7.fingers, { poseSeed: 9, seed: 340 + i })]));
await play(move, 900);
r = await state("Right"); l = await state("Left"); snd = await sounded();
check("left hand switches G7 -> E7 while the right keeps D minor", r.chord === "D Minor" && l.chord === "E7", `${r.chord} + ${l.chord}`);
check("only E7 sounded (5 voices); the right hand did not retrigger", snd.hammers === 5 && fundamentalsOk(snd.osc, e7) && strayOsc(snd.osc, [e7]).length === 0, `${snd.hammers} voices`);
// right hand leaves
const leave = []; for (let i = 0; i < 40; i++) leave.push(mp([leftHand(e7.fingers, { poseSeed: 9, seed: 400 + i })]));
await play(leave, 1100);
r = await state("Right"); l = await state("Left");
check("right hand leaves: its readout clears, left keeps E7", r.chord === "—" && r.gesture === "No hand" && l.chord === "E7");
check("right palm and tiles are dark again", r.lit.length === 0 && r.tiles.length === 0);

console.log("F. No repeated triggers from jitter");
const jit = (extra) => (m, o) => [rightHand(m ? CHORDS[0].fingers : [], { ...o, ...extra })];
await play(sequence(jit({ noise: 0.006, noiseZ: 0.024 }), 100, 55, { noise: 0.006, noiseZ: 0.024 }), 600);
snd = await sounded();
check("C held for 100 frames under double-strength landmark jitter: exactly one chord", snd.hammers === 4, `${snd.hammers} voices`);
const glitch = sequence((m, o) => [rightHand(m ? CHORDS[2].fingers : [], o)], 60, 31);
glitch[PRE + 30] = mp([rightHand([], { poseSeed: 31, seed: 5 })]); // one frame loses every finger
await play(glitch, 600); snd = await sounded();
check("a one-frame tracking glitch in a held E does not retrigger", snd.hammers === 4, `${snd.hammers} voices`);
const flick = [...sequence((m, o) => [rightHand(m ? CHORDS[1].fingers : [], o)], 12, 41)];
for (let i = 0; i < 2; i++) flick.push(mp([rightHand(CHORDS[2].fingers, { poseSeed: 41, seed: 900 + i })])); // 2 frames of another shape
for (let i = 0; i < 25; i++) flick.push(mp([rightHand(CHORDS[1].fingers, { poseSeed: 41, seed: 910 + i })]));
await play(flick, 600); snd = await sounded();
check("a 2-frame flash of another shape is ignored (D stays, one trigger)", snd.hammers === 4 && (await state("Right")).chord === "D Major", `${snd.hammers} voices`);

console.log("G. Shapes that are not chords do nothing");
const nothing = async (label, build, text) => { await play(sequence(build, 24, 77), 700); const s = await sounded(), st = await state(build.side ?? "Right"); check(label, s.hammers === 0 && st.chord === "—" && st.gesture.includes(text), `"${st.gesture}", ${s.hammers} voices`); };
const lt = (f) => (m, o) => [leftHand(m ? f : [], o)];
const rt = (f) => (m, o) => [rightHand(m ? f : [], o)];
await play(sequence(rt([]), 24, 70), 700); snd = await sounded(); let st = await state("Right");
check("closed fist: no chord", snd.hammers === 0 && st.chord === "—" && st.gesture === "No fingers extended", st.gesture);
await play(sequence(rt(["middle"]), 24, 71), 700); snd = await sounded(); st = await state("Right");
check("right hand, middle finger only: no chord", snd.hammers === 0 && /no chord for this hand/.test(st.gesture), st.gesture);
await play(sequence(rt(["index", "ring"]), 24, 72), 700); snd = await sounded(); st = await state("Right");
check("right hand, index + ring (a LEFT-hand chord shape): no chord", snd.hammers === 0 && /no chord/.test(st.gesture), st.gesture);
await play(sequence(lt(["thumb"]), 24, 73), 700); snd = await sounded(); st = await state("Left");
check("left hand, thumb only (a RIGHT-hand chord shape): no chord", snd.hammers === 0 && st.chord === "—", st.gesture);
await play(sequence(lt(["index", "middle", "ring"]), 24, 74), 700); snd = await sounded(); st = await state("Left");
check("left hand, three fingers: no chord", snd.hammers === 0 && st.chord === "—", st.gesture);

console.log("H. Same shape, different hand, different chord");
await play(sequence(rt(["index"]), 24, 80), 800); const rD = await state("Right");
await play(sequence(lt(["index"]), 24, 81), 800); const lD = await state("Left");
check("index finger: right hand = D Major, left hand = D7", rD.chord === "D Major" && lD.chord === "D7", `${rD.chord} / ${lD.chord}`);
await play(sequence(lt(CHORDS[0].fingers), 24, 82), 800); const lC = await state("Left");
check("open palm: left hand = C7 (right hand = C Major)", lC.chord === "C7");

console.log("\nProblems logged:", problems.length ? problems : "none");
check("no console errors", problems.length === 0);
await browser.close(); server.close(); process.exit(summary() ? 1 : 0);
