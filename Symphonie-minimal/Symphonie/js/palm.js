/**
 * Palm illustrations as SVG strings. The same drawing is used for the big
 * palm of each hand (all fingers out, lit when a gesture is detected) and for
 * the small gesture glyphs (extended fingers tall, folded fingers short).
 *
 * The right hand has its thumb on the left and the left hand is mirrored, as
 * in the mirrored camera picture.
 */
import { FINGERS } from "./chords.js";

const VIEW = { w: 240, h: 300 };
const LABEL = { thumb: "T", index: "I", middle: "M", ring: "R", little: "L" };

// Finger centre x, length when extended, and base y, drawn for a right hand.
const FINGER = {
  index: { x: 82, len: 104, base: 176 },
  middle: { x: 112, len: 118, base: 174 },
  ring: { x: 142, len: 106, base: 176 },
  little: { x: 170, len: 86, base: 184 },
};
const THUMB = { x: 70, y: 236, len: 86, angle: -42 };
const FOLDED_LEN = 30;
const WIDTH = 27;

/**
 * @param hand   "Right" or "Left"
 * @param mask   which fingers are extended (bit 0 thumb ... bit 4 little)
 * @param folded draw folded fingers short and dim (for gesture glyphs)
 * @param labels draw a letter on each finger (for the big palm)
 */
export function palmSVG({ hand, mask = 31, folded = false, labels = false }) {
  const mirror = hand === "Left";
  const mx = (x) => (mirror ? VIEW.w - x : x);
  const parts = [];

  parts.push(`<rect class="palm-body" x="60" y="150" width="120" height="124" rx="48"/>`);

  FINGERS.forEach((name, i) => {
    const on = (mask >> i) & 1;
    const cls = `finger ${on ? "ext" : "fold"}`;
    const letter = labels ? `<text class="flabel" x="__X__" y="__Y__">${LABEL[name]}</text>` : "";
    if (name === "thumb") {
      const len = on || !folded ? THUMB.len : FOLDED_LEN + 6;
      const angle = on || !folded ? THUMB.angle : -10;
      const x = mx(THUMB.x);
      const rot = mirror ? -angle : angle;
      const g = `<g class="${cls}" data-finger="thumb" transform="rotate(${rot} ${x} ${THUMB.y})">
        <rect x="${x - WIDTH / 2}" y="${THUMB.y - len}" width="${WIDTH}" height="${len + 10}" rx="${WIDTH / 2}"/>
        ${labels ? `<text class="flabel" x="${x}" y="${THUMB.y - len + 22}" transform="rotate(${-rot} ${x} ${THUMB.y - len + 18})">T</text>` : ""}
      </g>`;
      parts.push(g);
      return;
    }
    const f = FINGER[name];
    const len = on || !folded ? f.len : FOLDED_LEN;
    const x = mx(f.x);
    parts.push(`<g class="${cls}" data-finger="${name}">
      <rect x="${x - WIDTH / 2}" y="${f.base - len}" width="${WIDTH}" height="${len + 14}" rx="${WIDTH / 2}"/>
      ${letter.replace("__X__", x).replace("__Y__", f.base - len + 22)}
    </g>`);
  });

  return `<svg class="palm ${folded ? "glyph" : "big"}" data-hand="${hand}" viewBox="0 0 ${VIEW.w} ${VIEW.h}" role="img" aria-hidden="true" focusable="false">${parts.join("")}</svg>`;
}

/** Light up the given fingers on a big palm. `live` fingers get a thin ring. */
export function lightPalm(svg, mask, liveMask = 0) {
  svg.classList.toggle("has-gesture", mask !== 0);
  FINGERS.forEach((name, i) => {
    const el = svg.querySelector(`[data-finger="${name}"]`);
    if (!el) return;
    el.classList.toggle("on", Boolean((mask >> i) & 1));
    el.classList.toggle("live", Boolean((liveMask >> i) & 1) && !((mask >> i) & 1));
  });
}
