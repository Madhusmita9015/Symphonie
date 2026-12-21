/**
 * Chord player. One synthesized piano, one audio graph, used by the camera
 * gestures and by the soundboard alike.
 *
 * Right hand, left hand and soundboard each have their own voice group. A new
 * chord in a group gently releases that group's previous chord, so chords from
 * one source never pile up, while different sources can sound together.
 */
import { midiFreq } from "./chords.js";

const MAX_VOICES = 48;
const STRUM = 0.005; // seconds between chord notes, bass first
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export class ChordPlayer {
  constructor() {
    this.ctx = null;
    this.voices = [];
    this.starting = null;
    this.listeners = new Set();
  }

  on(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit() {
    for (const fn of this.listeners) fn(this.info());
  }

  info() {
    return {
      state: this.ctx?.state ?? "closed",
      baseLatency: this.ctx?.baseLatency ?? null,
      outputLatency: this.ctx?.outputLatency ?? null,
    };
  }

  get running() {
    return this.ctx?.state === "running";
  }

  /** Must be called from a user gesture the first time. Safe to call again. */
  resume() {
    if (this.starting) return this.starting;
    this.starting = this.init().finally(() => {
      this.starting = null;
    });
    return this.starting;
  }

  async init() {
    if (!this.ctx) {
      const Ctor = window.AudioContext ?? window.webkitAudioContext;
      if (!Ctor) throw new Error("Web Audio is not supported in this browser.");
      this.ctx = new Ctor({ latencyHint: "interactive" });
      this.build();
      this.ctx.addEventListener("statechange", () => this.emit());
    }
    if (this.ctx.state !== "running") await this.ctx.resume();
    this.emit();
  }

  build() {
    const ctx = this.ctx;

    // Gentle glue compression, then a fast limiter as a ceiling, so two chords
    // plus a click can never clip.
    const glue = ctx.createDynamicsCompressor();
    glue.threshold.value = -20;
    glue.knee.value = 20;
    glue.ratio.value = 3;
    glue.attack.value = 0.003;
    glue.release.value = 0.2;
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -4;
    limiter.knee.value = 0;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.001;
    limiter.release.value = 0.1;
    const master = ctx.createGain();
    master.gain.value = 0.85;
    master.connect(glue);
    glue.connect(limiter);
    limiter.connect(ctx.destination);

    // A small room
    const room = ctx.createConvolver();
    room.buffer = this.impulse(1.8);
    const wet = ctx.createGain();
    wet.gain.value = 0.2;
    room.connect(wet);
    wet.connect(master);

    this.groups = {};
    for (const name of ["Right", "Left", "Board"]) {
      const g = ctx.createGain();
      g.connect(master);
      g.connect(room);
      this.groups[name] = g;
    }
    this.noise = this.makeNoise();
  }

  /**
   * Play a whole chord.
   * @param chord an entry of CHORDS
   * @param source "Right", "Left" or "Board"
   * @returns false if audio is not running yet
   */
  play(chord, source = "Board") {
    if (!this.running) return false;
    const when = this.ctx.currentTime;
    this.release(source, 0.35);
    const count = chord.notes.length;
    // Keep chords of 4 and 5 notes at a similar loudness
    const base = 0.7 / Math.sqrt(count);
    chord.notes.forEach((midi, i) => {
      this.voice(midi, i === 0 ? base * 1.25 : base, source, when + i * STRUM);
    });
    return true;
  }

  voice(midi, level, source, when) {
    const ctx = this.ctx;
    const f0 = midiFreq(midi);
    const duration = clamp(4.4 - (midi - 36) * 0.05, 1.8, 4.4);
    const stop = when + duration + 0.1;

    const out = ctx.createGain();
    out.gain.setValueAtTime(0, when);
    out.gain.linearRampToValueAtTime(level, when + 0.004);
    out.connect(this.groups[source]);

    // Brightness fades as the string rings. The bass stays warm: its upper
    // partials (the 5th is a major third) must not cloud the chord's own third.
    const bass = midi < 48;
    const tone = ctx.createBiquadFilter();
    tone.type = "lowpass";
    tone.frequency.setValueAtTime(bass ? f0 * 4.5 : clamp(f0 * 7, 1800, 9000), when);
    tone.frequency.setTargetAtTime(bass ? f0 * 2.3 : clamp(f0 * 2.6, 900, 3200), when + 0.01, 0.25);
    tone.Q.value = 0.4;
    tone.connect(out);

    const oscillators = [];
    for (let n = 1; n <= 7; n += 1) {
      const strings = n <= 2 ? 2 : 1; // two slightly detuned strings for the low partials
      for (let s = 0; s < strings; s += 1) {
        const osc = ctx.createOscillator();
        osc.type = "sine";
        osc.frequency.value = f0 * n * Math.sqrt(1 + 0.00014 * n * n); // a touch of string stiffness
        if (s === 1) osc.detune.value = 3;
        const amp = ctx.createGain();
        amp.gain.setValueAtTime((0.32 / n ** 1.1) / strings, when);
        amp.gain.setTargetAtTime(0, when + 0.004, duration / (1.5 + n * 0.85));
        osc.connect(amp);
        amp.connect(tone);
        osc.start(when);
        osc.stop(stop);
        oscillators.push(osc);
      }
    }

    // Hammer thump
    const hammer = ctx.createBufferSource();
    hammer.buffer = this.noise;
    const band = ctx.createBiquadFilter();
    band.type = "bandpass";
    band.frequency.value = clamp(f0 * 3.5, 500, 3800);
    band.Q.value = 0.8;
    const thump = ctx.createGain();
    thump.gain.value = 0.2;
    hammer.connect(band);
    band.connect(thump);
    thump.connect(out);
    hammer.start(when);
    hammer.stop(when + 0.04);

    const voice = { out, oscillators, source, released: false };
    this.voices.push(voice);
    oscillators[0].onended = () => {
      const i = this.voices.indexOf(voice);
      if (i >= 0) this.voices.splice(i, 1);
      try {
        out.disconnect();
      } catch {
        /* already gone */
      }
    };
    while (this.voices.length > MAX_VOICES) {
      this.fade(this.voices.find((v) => !v.released) ?? this.voices[0], 0.06);
    }
  }

  /** Let go of a voice without a click. */
  fade(voice, seconds) {
    if (voice.released) return;
    voice.released = true;
    const now = this.ctx.currentTime;
    voice.out.gain.cancelScheduledValues(now);
    voice.out.gain.setTargetAtTime(0, now, seconds / 4);
    for (const osc of voice.oscillators) {
      try {
        osc.stop(now + seconds + 0.05);
      } catch {
        /* already stopped */
      }
    }
  }

  release(source, seconds) {
    for (const voice of this.voices) {
      if (voice.source === source) this.fade(voice, seconds);
    }
  }

  makeNoise() {
    const length = Math.floor(this.ctx.sampleRate * 0.04);
    const buffer = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i += 1) data[i] = (Math.random() * 2 - 1) * (1 - i / length) ** 3;
    return buffer;
  }

  /** A stereo room: decaying noise that darkens as it fades. */
  impulse(seconds) {
    const rate = this.ctx.sampleRate;
    const length = Math.floor(rate * seconds);
    const buffer = this.ctx.createBuffer(2, length, rate);
    const predelay = Math.floor(rate * 0.012);
    for (let ch = 0; ch < 2; ch += 1) {
      const data = buffer.getChannelData(ch);
      let low = 0;
      for (let i = predelay; i < length; i += 1) {
        const t = (i - predelay) / (length - predelay);
        low += (Math.random() * 2 - 1 - low) * (1 - 0.86 * t);
        data[i] = low * (1 - t) ** 3.2;
      }
    }
    return buffer;
  }
}
