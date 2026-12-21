/**
 * The 14 chords, the finger combination that plays each one, and the notes.
 * Everything else (gesture detection, audio, soundboard, guide) reads from here.
 */

export const FINGERS = ["thumb", "index", "middle", "ring", "little"];

const BIT = { thumb: 1, index: 2, middle: 4, ring: 8, little: 16 };

export const fingerMask = (names) => names.reduce((mask, name) => mask | BIT[name], 0);
export const maskFingers = (mask) => FINGERS.filter((name) => mask & BIT[name]);

const INTERVALS = {
  maj: [0, 4, 7],
  min: [0, 3, 7],
  dom7: [0, 4, 7, 10],
};

const TYPE_LABEL = { maj: "Major", min: "Minor", dom7: "Dominant 7th" };
const PITCH = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];

/** Bass note in octave 2, then the chord tones in octave 3 (C3 = MIDI 48). */
function chordNotes(root, type) {
  return [36 + root, ...INTERVALS[type].map((interval) => 48 + root + interval)];
}

export const pitchName = (midi) => PITCH[((midi % 12) + 12) % 12];
export const midiFreq = (midi) => 440 * 2 ** ((midi - 69) / 12);

function chord(id, hand, name, gesture, fingers, root, type) {
  return {
    id,
    hand,
    name,
    gesture,
    fingers,
    mask: fingerMask(fingers),
    root,
    type,
    quality: TYPE_LABEL[type],
    notes: chordNotes(root, type),
  };
}

const ALL = ["thumb", "index", "middle", "ring", "little"];

/** In soundboard order: C D E F G A Am Dm Em Bm C7 D7 E7 G7. */
export const CHORDS = [
  chord("C", "Right", "C Major", "Open palm", ALL, 0, "maj"),
  chord("D", "Right", "D Major", "Index", ["index"], 2, "maj"),
  chord("E", "Right", "E Major", "Index + Middle", ["index", "middle"], 4, "maj"),
  chord("F", "Right", "F Major", "Index + Middle + Ring", ["index", "middle", "ring"], 5, "maj"),
  chord("G", "Right", "G Major", "Index + Middle + Ring + Little", ["index", "middle", "ring", "little"], 7, "maj"),
  chord("A", "Right", "A Major", "Thumb only", ["thumb"], 9, "maj"),
  chord("Am", "Right", "A Minor", "Thumb + Index", ["thumb", "index"], 9, "min"),
  chord("Dm", "Right", "D Minor", "Thumb + Index + Middle", ["thumb", "index", "middle"], 2, "min"),
  chord("Em", "Right", "E Minor", "Thumb + Index + Little", ["thumb", "index", "little"], 4, "min"),
  chord("Bm", "Right", "B Minor", "Thumb + Little", ["thumb", "little"], 11, "min"),
  chord("C7", "Left", "C7", "Open palm", ALL, 0, "dom7"),
  chord("D7", "Left", "D7", "Index", ["index"], 2, "dom7"),
  chord("E7", "Left", "E7", "Index + Middle", ["index", "middle"], 4, "dom7"),
  chord("G7", "Left", "G7", "Index + Ring", ["index", "ring"], 7, "dom7"),
];

export const chordsFor = (hand) => CHORDS.filter((c) => c.hand === hand);

/** The chord a hand plays for a set of extended fingers, or null. */
export const chordFor = (hand, mask) =>
  CHORDS.find((c) => c.hand === hand && c.mask === mask) ?? null;

export const chordById = (id) => CHORDS.find((c) => c.id === id) ?? null;
