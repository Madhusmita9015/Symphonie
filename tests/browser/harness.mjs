import chromium from "@sparticuz/chromium";
import puppeteer from "puppeteer-core";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join } from "node:path";

import { fileURLToPath } from "node:url";
// The app loads MediaPipe and its model from CDNs. The tests serve local copies instead (see README.md).
export const ROOT = fileURLToPath(new URL("../..", import.meta.url)).replace(/\/$/, "");
const FIX = process.env.SYMPHONIE_FIXTURES ?? fileURLToPath(new URL("./fixtures", import.meta.url));
const MP = `${FIX}/node_modules/@mediapipe/tasks-vision`;
const MODEL = `${FIX}/hand_landmarker.task`;
const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript", ".css": "text/css; charset=utf-8", ".wasm": "application/wasm" };

export async function startServer() {
  const server = createServer(async (req, res) => {
    try {
      let p = decodeURIComponent(new URL(req.url, "http://x").pathname); if (p === "/") p = "/index.html";
      const body = await readFile(join(ROOT, p));
      res.writeHead(200, { "Content-Type": types[extname(p)] ?? "application/octet-stream", "Cache-Control": "no-store" }); res.end(body);
    } catch { res.writeHead(404); res.end("nf"); }
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { server, port: server.address().port };
}

export async function launch({ fakeCamera = true, args = [], width = 1440, height = 900, dpr = 1 } = {}) {
  const flags = [...chromium.args.filter((a) => !a.startsWith("--use-gl")), "--no-sandbox", "--autoplay-policy=no-user-gesture-required", "--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", ...args];
  if (fakeCamera) flags.push("--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream");
  return puppeteer.launch({ args: flags, executablePath: await chromium.executablePath(), headless: "shell", defaultViewport: { width, height, deviceScaleFactor: dpr } });
}

const SHIM = (realUrl) => `
import * as real from "${realUrl}";
export const FilesetResolver = real.FilesetResolver;
export const HandLandmarker = {
  async createFromOptions(vision, options) {
    window.__lastOptions = { delegate: options.baseOptions.delegate, numHands: options.numHands, hasBuffer: !!options.baseOptions.modelAssetBuffer };
    if (!window.__keepDelegate) options.baseOptions.delegate = "CPU";
    const lm = await real.HandLandmarker.createFromOptions(vision, options);
    const orig = lm.detectForVideo.bind(lm);
    window.__realDetects = 0;
    lm.detectForVideo = (video, ts) => {
      if (window.__script) return window.__script(ts); // scripted MediaPipe-shaped results (skips slow real inference)
      window.__realDetects++;
      return orig(video, ts);
    };
    return lm;
  },
};`;

export async function routes(page, opts = {}) {
  opts.log ??= [];
  await page.setRequestInterception(true);
  page.on("request", async (req) => {
    const url = req.url();
    const cors = { "Access-Control-Allow-Origin": "*", "Cross-Origin-Resource-Policy": "cross-origin" };
    const ok = (body, type, extra = {}) => req.respond({ status: 200, headers: { ...cors, "Content-Type": type, ...extra }, body });
    try {
      if (/fonts\.(googleapis|gstatic)\.com/.test(url)) return ok("", "text/css");
      if (/(jsdelivr\.net\/npm|unpkg\.com)\/@mediapipe\/tasks-vision@[\d.]+\/vision_bundle\.mjs/.test(url)) {
        if (opts.failBundle) return req.abort("connectionfailed");
        if (opts.shim) return ok(SHIM(`http://127.0.0.1:${opts.port}/__real_bundle.mjs`), "text/javascript");
        return ok(await readFile(`${MP}/vision_bundle.mjs`), "text/javascript");
      }
      if (url.endsWith("/__real_bundle.mjs")) return ok(await readFile(`${MP}/vision_bundle.mjs`), "text/javascript");
      const wasm = url.match(/tasks-vision@[\d.]+\/wasm\/(.+)$/);
      if (wasm) { if (opts.failBundle) return req.abort("connectionfailed"); return ok(await readFile(`${MP}/wasm/${wasm[1]}`), wasm[1].endsWith(".wasm") ? "application/wasm" : "text/javascript"); }
      if (url.startsWith("https://storage.googleapis.com/mediapipe-models/")) {
        if (opts.failModel) return req.respond({ status: 404, headers: cors, body: "no" });
        const body = await readFile(MODEL); return ok(body, "application/octet-stream", { "Content-Length": String(body.length) });
      }
    } catch (e) { try { await req.abort(); } catch {} return; }
    return req.continue();
  });
}

/** Records what the Web Audio graph really does: oscillator pitches and times, hammer noise bursts, and the final output. */
export const AUDIO_TAP = () => {
  window.__osc = []; window.__hammers = []; window.__out = null;
  const os = OscillatorNode.prototype.start;
  OscillatorNode.prototype.start = function (when = 0) { window.__osc.push({ f: this.frequency.value, when, now: this.context.currentTime, wall: performance.now(), detune: this.detune.value }); return os.apply(this, arguments); };
  const bs = AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start = function (when = 0) { if (this.buffer && this.buffer.duration < 0.05) window.__hammers.push({ when, now: this.context.currentTime, wall: performance.now(), i: window.__i }); return bs.apply(this, arguments); };
  const oc = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function (dest, ...rest) {
    if (dest instanceof AudioDestinationNode && !window.__out) {
      const an = this.context.createAnalyser(); an.fftSize = 32768; an.smoothingTimeConstant = 0; oc.call(this, an); window.__out = an;
    }
    return oc.call(this, dest, ...rest);
  };
  window.__reset = () => { window.__osc.length = 0; window.__hammers.length = 0; };
  /** Continuously tracks the highest output sample until stopped. */
  window.__trackPeak = () => { window.__pkMax = 0; window.__pkRun = true; const d = new Float32Array(window.__out.fftSize); (async () => { while (window.__pkRun) { window.__out.getFloatTimeDomainData(d); for (let i = 0; i < d.length; i++) { const v = Math.abs(d[i]); if (v > window.__pkMax) window.__pkMax = v; } await new Promise((r) => setTimeout(r, 15)); } })(); };
  /** Max |sample| seen at the final output over ms. */
  window.__peak = async (ms = 500) => { const d = new Float32Array(window.__out.fftSize); let m = 0; const end = performance.now() + ms; while (performance.now() < end) { window.__out.getFloatTimeDomainData(d); for (let i = 0; i < d.length; i++) { const v = Math.abs(d[i]); if (v > m) m = v; } await new Promise((r) => setTimeout(r, 20)); } return m; };
  /** Mean dB level at each frequency over `ms`, starting `skip` ms after the call (so the attack noise is excluded). */
  window.__spectrum = async (freqs, ms = 450, skip = 150) => {
    const an = window.__out, n = an.frequencyBinCount, sr = an.context.sampleRate, d = new Float32Array(n);
    const bin = (f) => Math.round((f / sr) * an.fftSize);
    const peakNear = (f) => { let m = -200; for (let b = bin(f) - 1; b <= bin(f) + 1; b++) m = Math.max(m, d[b]); return m; };
    await new Promise((r) => setTimeout(r, skip));
    const sum = new Map(); let frames = 0; const end = performance.now() + ms;
    while (performance.now() < end) { an.getFloatFrequencyData(d); for (const f of freqs) sum.set(f, (sum.get(f) ?? 0) + peakNear(f)); frames++; await new Promise((r) => setTimeout(r, 30)); }
    return Object.fromEntries([...sum].map(([f, v]) => [f, v / frames]));
  };
};

export function watch(page) {
  const problems = [];
  page.on("pageerror", (e) => problems.push("pageerror: " + e.message));
  page.on("console", (m) => { if (m.type() === "error" && !/^INFO: Created TensorFlow Lite/.test(m.text())) problems.push("console.error: " + m.text()); });
  return problems;
}
let pass = 0, fail = 0;
export const check = (name, cond, extra = "") => { if (cond) { pass++; console.log("  PASS", name, extra); } else { fail++; console.log("  FAIL", name, extra); } };
export const summary = () => { console.log(`\n${pass} passed, ${fail} failed`); return fail; };
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const seedLite = () => localStorage.setItem("symphonie.lite", "1");
