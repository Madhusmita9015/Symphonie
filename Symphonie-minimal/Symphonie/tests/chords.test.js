import test from "node:test";
import assert from "node:assert/strict";
import { CHORDS, chordFor, chordById, chordsFor, fingerMask, pitchName } from "../js/chords.js";

test("exactly the 14 chords, in soundboard order", () => {
  assert.deepEqual(
    CHORDS.map((c) => c.id),
    ["C", "D", "E", "F", "G", "A", "Am", "Dm", "Em", "Bm", "C7", "D7", "E7", "G7"],
  );
  assert.equal(chordsFor("Right").length, 10);
  assert.equal(chordsFor("Left").length, 4);
});

test("gesture table matches the specification exactly", () => {
  const spec = {
    Right: [
      ["C", "C Major", ["thumb", "index", "middle", "ring", "little"]],
      ["D", "D Major", ["index"]],
      ["E", "E Major", ["index", "middle"]],
      ["F", "F Major", ["index", "middle", "ring"]],
      ["G", "G Major", ["index", "middle", "ring", "little"]],
      ["A", "A Major", ["thumb"]],
      ["Am", "A Minor", ["thumb", "index"]],
      ["Dm", "D Minor", ["thumb", "index", "middle"]],
      ["Em", "E Minor", ["thumb", "index", "little"]],
      ["Bm", "B Minor", ["thumb", "little"]],
    ],
    Left: [
      ["C7", "C7", ["thumb", "index", "middle", "ring", "little"]],
      ["D7", "D7", ["index"]],
      ["E7", "E7", ["index", "middle"]],
      ["G7", "G7", ["index", "ring"]],
    ],
  };
  for (const [hand, rows] of Object.entries(spec)) {
    for (const [id, name, fingers] of rows) {
      const c = chordFor(hand, fingerMask(fingers));
      assert.ok(c, `${hand} ${id}`);
      assert.equal(c.id, id);
      assert.equal(c.name, name);
      assert.deepEqual(c.fingers, fingers);
    }
  }
});

test("each hand has no two chords on the same finger combination", () => {
  for (const hand of ["Right", "Left"]) {
    const masks = chordsFor(hand).map((c) => c.mask);
    assert.equal(new Set(masks).size, masks.length);
  }
});

test("unmapped combinations return no chord", () => {
  assert.equal(chordFor("Right", 0), null); // fist
  assert.equal(chordFor("Left", fingerMask(["thumb"])), null);
  assert.equal(chordFor("Right", fingerMask(["index", "ring"])), null);
  assert.equal(chordFor("Left", fingerMask(["index", "middle", "ring"])), null);
});

test("every chord contains exactly the right notes", () => {
  const pcs = (id) => new Set(chordById(id).notes.map((n) => n % 12));
  const want = {
    C: [0, 4, 7], D: [2, 6, 9], E: [4, 8, 11], F: [5, 9, 0], G: [7, 11, 2], A: [9, 1, 4],
    Am: [9, 0, 4], Dm: [2, 5, 9], Em: [4, 7, 11], Bm: [11, 2, 6],
    C7: [0, 4, 7, 10], D7: [2, 6, 9, 0], E7: [4, 8, 11, 2], G7: [7, 11, 2, 5],
  };
  for (const [id, notes] of Object.entries(want)) {
    assert.deepEqual([...pcs(id)].sort((a, b) => a - b), [...notes].sort((a, b) => a - b), id);
    const c = chordById(id);
    assert.equal(c.notes[0] % 12, c.root, `${id} bass is the root`);
    assert.ok(c.notes.every((n) => n >= 36 && n <= 72), `${id} register`);
  }
  assert.equal(pitchName(chordById("Bm").notes[0]), "B");
});
