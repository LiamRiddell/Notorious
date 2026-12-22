/**
 * @module
 * The note faces board (#2885): a note in each typeface of the closed list, for the play that reads
 * the face of its prose.
 */
import { FONT_FAMILIES } from "@notorious/model/blocks";
import { type HarnessBoard, note } from "./fixtures/baseBoards.ts";

/**
 * One plain note with no face set (`note-font-none`) alone on the board, so the story that reads
 * its prose in the kit's own faces has a picture of its own (#3192).
 */
export function noteWithoutAFaceBoard(): HarnessBoard {
  const text = "Plain words here\n## Heading here\n- [ ] Check this\na = 1";
  return {
    blocks: [note({ id: "note-font-none", x: 0, y: 0, w: 300, h: 220, title: "none", text })],
    connectors: [],
    results: [],
  };
}

/**
 * The note faces board (#2885): a note in each typeface of the closed list (`note-font-<id>`), each
 * with a paragraph, a heading, a checklist item and a Solve line, and a note with no face set
 * (`note-font-none`) beside them.
 */
export function noteFacesBoard(): HarnessBoard {
  const text = "Plain words here\n## Heading here\n- [ ] Check this\na = 1";
  const faces = FONT_FAMILIES.map((family, index) =>
    note({
      id: `note-font-${family}`,
      x: (index % 5) * 340,
      y: Math.floor(index / 5) * 260,
      w: 300,
      h: 220,
      title: family,
      text,
      style: { fontFamily: family },
    })
  );
  const row = Math.ceil(FONT_FAMILIES.length / 5) * 260;
  return {
    blocks: [
      ...faces,
      note({ id: "note-font-none", x: 0, y: row, w: 300, h: 220, title: "none", text }),
    ],
    connectors: [],
    results: [],
  };
}
