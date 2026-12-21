import { startServer, launch, routes, AUDIO_TAP, watch, check, summary, sleep, seedLite } from "./harness.mjs";
import { CHORDS, midiFreq } from "../../js/chords.js";
const { server, port } = await startServer();
const browser = await launch({ fakeCamera: false });   // NO camera device at all: the board must still work
const page = await browser.newPage(); await routes(page, { port }); await page.evaluateOnNewDocument(AUDIO_TAP); await page.evaluateOnNewDocument(seedLite);
const problems = watch(page);
await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: "load" }); await sleep(700);

console.log("A. Page structure");
const s = await page.evaluate(() => ({ keys: document.querySelectorAll(".key").length, tiles: document.querySelectorAll(".tile").length, palms: document.querySelectorAll(".palm.big").length, glyphs: document.querySelectorAll(".palm.glyph").length, ids: [...document.querySelectorAll(".key")].map((k) => k.querySelector(".k-id").textContent), rt: document.querySelectorAll("#tiles-Right .tile").length, lt: document.querySelectorAll("#tiles-Left .tile").length, gate: !document.querySelector("#gate").hidden, cursor: document.documentElement.classList.contains("has-cursor") }));
check("14 soundboard keys in the specified order", s.keys === 14 && s.ids.join(",") === "C,D,E,F,G,A,Am,Dm,Em,Bm,C7,D7,E7,G7", s.ids.join(","));
check("14 gesture tiles (10 right + 4 left) with glyphs, and 2 big palms", s.tiles === 14 && s.rt === 10 && s.lt === 4 && s.glyphs === 14 && s.palms === 2);
check("camera gate shown, nothing auto-started", s.gate);
const silk = await page.evaluate(() => { const c = document.querySelector("#silk"); const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data; const set = new Set(); for (let i = 0; i < d.length; i += 4000) set.add(d[i] + "," + d[i + 1] + "," + d[i + 2]); return set.size; });
check("silk background painted", silk > 20, `${silk} colours`);

console.log("B. Soundboard works with no camera: every key plays its complete chord");
const keys = await page.$$(".key");
for (let i = 0; i < 14; i++) {
  const chord = CHORDS[i];
  await page.evaluate(() => window.__reset?.());
  await sleep(4200); // the previous chord and its room tail must be gone, or its notes bleed into this measurement
  await page.evaluate(() => window.__reset());
  await keys[i].click();
  const freqs = chord.notes.map(midiFreq);
  // Pitch-class profile of the real output: loudest level at each of the 12 pitch classes (octaves 3-4, where the triad lives; semitone neighbours are further apart than the FFT window skirts)
  const probe = []; for (let pc = 0; pc < 12; pc++) for (const oct of [3, 4]) probe.push(midiFreq(12 * (oct + 1) + pc));
  const spec = await page.evaluate((p) => window.__spectrum(p, 420), probe);
  const chroma = Array.from({ length: 12 }, (_, pc) => Math.max(...[3, 4].map((oct) => spec[midiFreq(12 * (oct + 1) + pc)])));
  const want = new Set(chord.notes.map((n) => n % 12));
  const ranked = chroma.map((db, pc) => ({ pc, db })).sort((a, b) => b.db - a.db);
  const top = new Set(ranked.slice(0, want.size).map((r) => r.pc));
  const worstChordTone = Math.min(...[...want].map((pc) => chroma[pc]));
  const loudestOther = Math.max(...chroma.filter((_, pc) => !want.has(pc)));
  const osc = await page.evaluate(() => window.__osc.map((o) => o.f));
  const hammers = await page.evaluate(() => window.__hammers.length);
  const fund = freqs.map((f) => osc.some((o) => Math.abs(o / f - Math.sqrt(1 + 0.00014)) < 0.0006));
  const stray = osc.filter((o) => !freqs.some((f) => { for (let n = 1; n <= 7; n++) if (Math.abs(o / (f * n * Math.sqrt(1 + 0.00014 * n * n)) - 1) < 0.0008) return true; return false; }));
  const sameSet = [...want].every((pc) => top.has(pc)) && top.size === want.size;
  check(`${chord.id.padEnd(2)} ${chord.name.padEnd(8)} notes ${chord.notes.join(",")}: all notes synthesized, none extra, output pitch classes = chord`, fund.every(Boolean) && stray.length === 0 && hammers === chord.notes.length && sameSet && worstChordTone - loudestOther > 5, `weakest chord tone ${(worstChordTone - loudestOther).toFixed(1)} dB above loudest non-chord pitch`);
}

console.log("C. Audio engine");
await sleep(1500); await page.evaluate(() => window.__reset());
const lat = await (async () => { await page.evaluate(() => window.__reset()); await keys[0].click(); await sleep(100); return page.evaluate(() => { const first = window.__osc[0], last = window.__osc.at(-1); return { lead: +((first.when - first.now) * 1000).toFixed(1), span: +((last.when - first.when) * 1000).toFixed(1), n: window.__osc.length }; }); })();
check("note scheduled immediately (first note starts within one render quantum of the click)", lat.lead < 12 && lat.span <= 25, JSON.stringify(lat));
const base = await page.evaluate(() => ({ chip: document.querySelector("#chip-audio").innerText, state: window.__out?.context.state, lat: window.__out ? (window.__out.context.baseLatency * 1000).toFixed(1) : null }));
check("audio running and reported", base.state === "running" && /Audio ready/.test(base.chip), JSON.stringify(base));
await sleep(1500);
const peaks = {};
for (const [name, ids] of [["one chord", [3]], ["five keys mashed", [0, 4, 6, 10, 13]]]) {
  await page.evaluate(() => window.__reset());
  const p = page.evaluate(() => window.__peak(900));
  for (const i of ids) { await keys[i].click(); await sleep(40); }
  peaks[name] = await p;
}
check("one chord: loud enough, no clipping", peaks["one chord"] > 0.15 && peaks["one chord"] < 0.95, JSON.stringify(peaks));
check("five chords mashed together never clip", peaks["five keys mashed"] < 0.99, JSON.stringify(peaks));
await sleep(6500);
const decay = await page.evaluate(() => window.__peak(300));
check("chords die away on their own within ~7 s (no stuck notes)", decay < 0.01, `peak ${decay.toFixed(4)}`);
// retrigger same key quickly: old chord is released, voice count stays bounded
await page.evaluate(() => window.__reset());
for (let i = 0; i < 12; i++) { await keys[0].click(); await sleep(60); }
const peakMash = await page.evaluate(() => window.__peak(200));
check("hammering one key 12x stays clean", peakMash < 0.99, `peak ${peakMash.toFixed(3)}`);

console.log("D. Keyboard access");
await page.evaluate(() => window.__reset());
await keys[5].focus(); await page.keyboard.press("Enter"); await sleep(150);
check("Enter on a focused key plays the chord (A major)", await page.evaluate(() => window.__hammers.length) === 4);
await page.evaluate(() => window.__reset()); await page.keyboard.press("Space"); await sleep(150);
check("Space plays it too", await page.evaluate(() => window.__hammers.length) === 4);

console.log("E. UI feedback");
check("pressing a key lights it", await (async () => { await keys[7].click(); return page.evaluate(() => document.querySelector('.key[data-chord="Dm"]').classList.contains("ring")); })());
console.log("\nProblems logged:", problems.length ? problems : "none");
check("no console errors", problems.length === 0);
await browser.close(); server.close(); process.exit(summary() ? 1 : 0);
