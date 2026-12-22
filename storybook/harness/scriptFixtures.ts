/**
 * @module
 * The scripts board (ADR-0415): text that names no face, written in many scripts, drawn in the
 * bundled canvas faces. A note holds Solve lines in Cyrillic, Devanagari and Arabic beside Latin,
 * stickies and a text block hold greetings in every script with a face of its own, and one sticky
 * stores the brand face `sans` to show that an older board's choice is kept. CJK is left out:
 * Storybook carries the canvas and script faces inline, not the CJK slices.
 */
import { type HarnessBoard, note } from "./fixtures/baseBoards.ts";

/**
 * The greetings each sticky reads, one row of scripts each.
 */
const GREETINGS: readonly (readonly [string, string])[] = [
  ["scripts-latin", "Hello · Привет · Γειά σου\nŁódź · Tiếng Việt · Ærø"],
  ["scripts-right-to-left", "مرحبا بالعالم\nשלום עולם"],
  ["scripts-indic", "नमस्ते · হ্যালো · ਸਤ ਸ੍ਰੀ ਅਕਾਲ\nનમસ્તે · ନମସ୍କାର · வணக்கம்"],
  ["scripts-south", "హలో · ಹಲೋ · ഹലോ\nආයුබෝවන්"],
  ["scripts-southeast", "สวัสดี · ສະບາຍດີ\nសួស្តី · မင်္ဂလာပါ"],
  ["scripts-caucasus", "Բարեւ · გამარჯობა\nሰላም ዓለም"],
];

/**
 * The scripts board: a note with Solve lines in four scripts, six stickies of greetings, a text
 * block and a sticky that keeps the brand face.
 */
export function scriptsBoard(): HarnessBoard {
  // The greetings in a grid of three to a row, right of the note.
  const stickies = GREETINGS.map(([id, text], index) =>
    note({
      id,
      kind: "sticky",
      x: 360 + (index % 3) * 260,
      y: Math.floor(index / 3) * 240,
      w: 220,
      h: 200,
      text,
    })
  );
  return {
    blocks: [
      // A Solve note whose lines and title mix four scripts.
      note({
        id: "scripts-note",
        x: 0,
        y: 0,
        w: 320,
        h: 260,
        title: "Поездка · यात्रा · رحلة",
        text: "Билеты = 2 × 120\nहोटल = 3 × 80\nطعام = 45\nTotal = Билеты + होटल + طعام",
      }),
      ...stickies,
      // A text block, then a sticky that stored the brand face and keeps it.
      note({
        id: "scripts-text",
        kind: "text",
        x: 0,
        y: 300,
        w: 320,
        h: 80,
        text: "Une note, ein Text, μια σημείωση, një shënim",
      }),
      note({
        id: "scripts-brand",
        kind: "sticky",
        x: 0,
        y: 420,
        w: 220,
        h: 200,
        text: "A sticky that chose Bricolage Grotesque keeps it",
        style: { fontFamily: "sans" },
      }),
    ],
    connectors: [],
    results: [],
  };
}
