import { mkdirSync } from "node:fs";
mkdirSync("shots", { recursive: true });
import { startServer, launch, routes, AUDIO_TAP, sleep, seedLite, check, summary } from "./harness.mjs";
import { makeHand, result } from "../hand-model.js";
import { CHORDS } from "../../js/chords.js";
const { server, port } = await startServer();
const sizes = [["desktop", 1440, 900, 1], ["tablet", 768, 1024, 2], ["phone", 390, 844, 2], ["small-phone", 320, 640, 2]];
for (const [name, w, h, dpr] of sizes) {
  const browser = await launch({ fakeCamera: true, width: w, height: h, dpr });
  const page = await browser.newPage(); await page.setViewport({ width: w, height: h, deviceScaleFactor: dpr, hasTouch: name !== "desktop", isMobile: name !== "desktop" });
  await routes(page, { port, shim: true }); await page.evaluateOnNewDocument(AUDIO_TAP); await page.evaluateOnNewDocument(seedLite);
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: "load" }); await sleep(900);
  const idle = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: innerWidth }));
  await page.screenshot({ path: `shots/${name}-start.png`, fullPage: true });
  await page.click("#start"); await page.waitForFunction(() => document.querySelector("#gate").hidden, { timeout: 90000 });
  const dm = CHORDS.find((c) => c.id === "Dm"), g7 = CHORDS.find((c) => c.id === "G7");
  const R = (f, o) => ({ lm: makeHand("Right", f, { cx: 0.3, cy: 0.62, scale: 14, poseSeed: 7, ...o }), label: "Left" }), L = (f, o) => ({ lm: makeHand("Left", f, { cx: 0.7, cy: 0.62, scale: 14, poseSeed: 8, ...o }), label: "Right" });
  const fr = []; for (let i = 0; i < 10; i++) fr.push(result([R([], { seed: i }), L([], { seed: i })])); for (let i = 0; i < 30; i++) fr.push(result([R(dm.fingers, { seed: 50 + i }), L(g7.fingers, { seed: 50 + i })]));
  await page.evaluate((fr) => { window.__i = 0; window.__script = () => fr[Math.min(window.__i++, fr.length - 1)]; }, fr);
  await page.waitForFunction((n) => window.__i >= n, { timeout: 90000 }, fr.length); await sleep(900);
  await page.screenshot({ path: `shots/${name}-playing.png`, fullPage: true });
  const m = await page.evaluate(() => {
    const r = (s) => document.querySelector(s).getBoundingClientRect();
    const keys = [...document.querySelectorAll(".key")].map((k) => k.getBoundingClientRect());
    const tiles = [...document.querySelectorAll(".tile")].map((k) => k.getBoundingClientRect());
    return { sw: document.documentElement.scrollWidth, iw: innerWidth, minKeyW: Math.min(...keys.map((k) => k.width)), minKeyH: Math.min(...keys.map((k) => k.height)), keysInView: keys.every((k) => k.left >= -1 && k.right <= innerWidth + 1), tilesInView: tiles.every((k) => k.left >= -1 && k.right <= innerWidth + 1), stageW: r("#stage").width, stageH: r("#stage").height, ar: +(r("#stage").width / r("#stage").height).toFixed(3), palmW: r("#palm-Right svg").width, cursor: document.documentElement.classList.contains("has-cursor"), fontDisplay: getComputedStyle(document.querySelector("h1")).fontFamily.slice(0, 22), silk: !!document.querySelector("#silk") };
  });
  check(`${name} ${w}px: no horizontal scrolling (idle and playing)`, idle.sw <= idle.iw && m.sw <= m.iw, `scrollWidth ${m.sw}/${m.iw}`);
  check(`${name}: all 14 keys fully on screen, tappable (>= 44 px tall)`, m.keysInView && m.minKeyH >= 44 && m.minKeyW >= 44, `smallest key ${m.minKeyW.toFixed(0)}x${m.minKeyH.toFixed(0)}`);
  check(`${name}: all 14 gesture tiles fit on screen`, m.tilesInView);
  check(`${name}: camera frame keeps the real 4:3 aspect so landmarks line up`, Math.abs(m.ar - 640 / 480) < 0.02, `ratio ${m.ar}, ${m.stageW.toFixed(0)}x${m.stageH.toFixed(0)}`);
  console.log(`     palm ${m.palmW.toFixed(0)} px wide, custom cursor ${m.cursor}, display font ${m.fontDisplay}`);
  await browser.close();
}
server.close(); process.exit(summary() ? 1 : 0);
