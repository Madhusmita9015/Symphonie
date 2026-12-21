import { startServer, launch, routes, AUDIO_TAP, check, summary, sleep, seedLite, ROOT } from "./harness.mjs";
import { pathToFileURL } from "node:url";
const { server, port } = await startServer();
const gate = (page) => page.evaluate(() => ({ state: document.querySelector("#gate").dataset.state, hidden: document.querySelector("#gate").hidden, err: document.querySelector("#gate-error").textContent, btn: document.querySelector("#start").textContent, steps: [...document.querySelectorAll("#load-steps li")].map((l) => `${l.dataset.step}:${l.dataset.fail === "true" ? "FAIL" : l.dataset.done === "true" ? "ok" : "?"}`).join(" "), chip: document.querySelector("#chip-track").innerText }));
const boardWorks = async (page) => { await page.evaluate(() => window.__reset?.()); const keys = await page.$$(".key"); await keys[4].click(); await sleep(300); return page.evaluate(() => window.__hammers.length === 4); };
async function fresh(opts = {}, route = {}) {
  const browser = await launch({ fakeCamera: opts.fakeCamera ?? false, args: opts.args });
  const page = await browser.newPage(); const ro = { port, shim: true, ...route }; await routes(page, ro);
  await page.evaluateOnNewDocument(AUDIO_TAP); await page.evaluateOnNewDocument(seedLite);
  return { browser, page, ro };
}
async function stub(name, errName, expect) {
  const { browser, page } = await fresh();
  await page.evaluateOnNewDocument((e) => { navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException("x", e)); }, errName);
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: "load" }); await sleep(400);
  await page.click("#start"); await page.waitForFunction(() => document.querySelector("#gate").dataset.state === "error", { timeout: 30000 }).catch(() => {});
  const g = await gate(page);
  check(name, g.state === "error" && expect.test(g.err) && g.btn === "Try again" && /camera:FAIL/.test(g.steps) && g.chip === "Not running", JSON.stringify(g.err));
  check("   gate stays on the camera only; soundboard still plays a full chord", await boardWorks(page));
  await browser.close();
}
console.log("E. Camera permission and error handling");
await stub("permission denied: explains how to allow it", "NotAllowedError", /blocked.*address bar/i);
await stub("no camera connected: says so", "NotFoundError", /No camera was found/);
await stub("camera busy: tells you to close the other app", "NotReadableError", /busy/i);
await stub("security block: handled like denied", "SecurityError", /blocked/i);

{ // really no camera hardware
  const { browser, page } = await fresh({ fakeCamera: false });
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: "load" }); await sleep(400);
  await page.click("#start"); await page.waitForFunction(() => document.querySelector("#gate").dataset.state === "error", { timeout: 40000 }).catch(() => {});
  const g = await gate(page);
  check("browser with no camera device at all (real, unstubbed)", g.state === "error" && g.err.length > 20, JSON.stringify(g.err));
  check("   soundboard works", await boardWorks(page));
  await browser.close();
}
{ // permission prompt auto-denied by the browser itself (no fake UI flag, but a fake device exists)
  const browser = await launch({ fakeCamera: false, args: ["--use-fake-device-for-media-stream"] });
  const page = await browser.newPage(); await routes(page, { port, shim: true }); await page.evaluateOnNewDocument(AUDIO_TAP); await page.evaluateOnNewDocument(seedLite);
  const ctx = browser.defaultBrowserContext(); await ctx.overridePermissions(`http://127.0.0.1:${port}`, []);
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: "load" }); await sleep(500);
  await page.click("#start"); await page.waitForFunction(() => document.querySelector("#gate").dataset.state === "error", { timeout: 40000 }).catch(() => {});
  const g = await gate(page);
  check("real browser-level permission denial is caught with a clear message", g.state === "error" && /allowed|blocked/i.test(g.err), JSON.stringify(g.err));
  await browser.close();
}
{ // looser constraints retry
  const { browser, page } = await fresh({ fakeCamera: true });
  await page.evaluateOnNewDocument(() => { const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices); window.__calls = 0; navigator.mediaDevices.getUserMedia = (c) => { window.__calls++; if (c.video && c.video.facingMode) return Promise.reject(new DOMException("x", "OverconstrainedError")); return real(c); }; });
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: "load" }); await sleep(300); await page.click("#start");
  await page.waitForFunction(() => document.querySelector("#gate").hidden, { timeout: 90000 }).catch(() => {});
  check("a camera that rejects the requested settings is retried with plain settings and starts", await page.evaluate(() => document.querySelector("#gate").hidden), `${await page.evaluate(() => window.__calls)} attempts`);
  await browser.close();
}
{ // hand-tracking library unreachable, then recovers on retry
  const { browser, page, ro } = await fresh({ fakeCamera: true }, { failBundle: true });
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: "load" }); await sleep(300); await page.click("#start");
  await page.waitForFunction(() => document.querySelector("#gate").dataset.state === "error", { timeout: 60000 }).catch(() => {});
  let g = await gate(page);
  check("tracking library unreachable (offline): clear message, model step failed", /Could not load the hand tracking/.test(g.err) && /model:FAIL/.test(g.steps), JSON.stringify(g.err));
  check("   camera released after the failed start (no stuck camera light)", await page.evaluate(() => document.querySelector("#video").srcObject === null));
  check("   soundboard still plays", await boardWorks(page));
  ro.failBundle = false;
  await page.click("#start"); await page.waitForFunction(() => document.querySelector("#gate").hidden, { timeout: 90000 }).catch(() => {});
  check("   Try again works once the network is back", await page.evaluate(() => document.querySelector("#gate").hidden));
  await browser.close();
}
{ // model download fails
  const { browser, page } = await fresh({ fakeCamera: true }, { failModel: true });
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: "load" }); await sleep(300); await page.click("#start");
  await page.waitForFunction(() => document.querySelector("#gate").dataset.state === "error", { timeout: 60000 }).catch(() => {});
  const g = await gate(page);
  check("hand model download fails: specific message", /Could not download the hand model/.test(g.err), JSON.stringify(g.err));
  await browser.close();
}
{ // camera unplugged while running; then stop button
  const { browser, page } = await fresh({ fakeCamera: true });
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: "load" }); await sleep(300); await page.click("#start");
  await page.waitForFunction(() => document.querySelector("#gate").hidden, { timeout: 90000 });
  check("camera running: gate hidden, Camera off button shown", await page.evaluate(() => !document.querySelector("#stage-tools").hidden));
  await page.evaluate(() => { const t = document.querySelector("#video").srcObject.getVideoTracks()[0]; t.stop(); t.dispatchEvent(new Event("ended")); }); await sleep(500);
  let g = await gate(page);
  check("camera unplugged mid-session: Reconnect prompt, tracking stopped", g.state === "error" && /disconnected/.test(g.err) && g.btn === "Reconnect" && g.chip === "Camera off", JSON.stringify(g));
  check("   soundboard still plays", await boardWorks(page));
  await page.click("#start"); await page.waitForFunction(() => document.querySelector("#gate").hidden, { timeout: 90000 }).catch(() => {});
  check("   Reconnect restarts the camera", await page.evaluate(() => document.querySelector("#gate").hidden));
  await page.click("#stop-camera"); await sleep(400);
  g = await gate(page);
  check("Camera off button stops the stream and returns to the start screen", g.state === "idle" && await page.evaluate(() => document.querySelector("#video").srcObject === null && document.querySelector("#m-fps").textContent === "—"), JSON.stringify(g.state));
  await browser.close();
}
{ // insecure origin
  const { browser, page } = await fresh({ fakeCamera: false, args: ["--host-resolver-rules=MAP insecure.test 127.0.0.1"] });
  await page.goto(`http://insecure.test:${port}/`, { waitUntil: "load" }); await sleep(600);
  let g = await gate(page);
  check("insecure origin: explained before pressing anything", !(await page.evaluate(() => window.isSecureContext)) && /https or http:\/\/localhost/.test(g.err), JSON.stringify(g.err));
  await page.click("#start"); await page.waitForFunction(() => document.querySelector("#gate").dataset.state === "error", { timeout: 20000 }).catch(() => {});
  check("   Start there fails gracefully with the same message", /https or http:\/\/localhost/.test((await gate(page)).err));
  check("   soundboard works", await boardWorks(page));
  await browser.close();
}
{ // file://
  const browser = await launch({ fakeCamera: false });
  const page = await browser.newPage(); await page.goto(pathToFileURL(ROOT + "/index.html").href, { waitUntil: "load" }); await sleep(500);
  const v = await page.evaluate(() => { const e = document.querySelector(".file-warning"); return { shown: getComputedStyle(e).display !== "none" && e.getBoundingClientRect().height > 0, text: e.innerText.slice(0, 70) }; });
  check("opened as a file: tells you to use a local server", v.shown, v.text);
  await browser.close();
}
server.close(); process.exit(summary() ? 1 : 0);
