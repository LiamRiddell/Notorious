/**
 * @module
 * The face a note's prose is drawn in (#2885), which the kit's build does not carry yet. A note
 * that names a typeface in its style sets `font-family` on its card, but the kit's prose rows
 * (`NoteText`, `NoteHeading`) set their own face from `--font-sans` through their type classes, and
 * the card resets that token to the board's own sans so its kit parts keep their look (ADR-0415),
 * so the chosen face never reached the prose. The card now also names its face in
 * `--nui-note-prose-font`, and the prose rows draw in it, falling back to the kit's own face when
 * the note names none.
 *
 * The face covers the prose: paragraphs, headings, list and quote rows and the labels of checklist
 * items. It does not cover the Solve lines (the kit's mono face, as numbers line up in it), a
 * result, the Total strip, or `code` inside prose, which stay as the kit draws them.
 *
 * ```mermaid
 * flowchart LR
 *   STYLE["note style: font family"] --> CARD["cardStyle sets --nui-note-prose-font"]
 *   CARD --> PROSE["NoteText and NoteHeading: font-family"]
 *   CARD -.-> LINES["Solve lines: mono, unchanged"]
 * ```
 */

/**
 * The custom property a card sets to the face its note's prose is drawn in.
 */
export const NOTE_PROSE_FONT_TOKEN = "--nui-note-prose-font";

/**
 * The prose rows' face: the card's named face, else the kit's own sans. Written one step more
 * specific than the kit's type classes, so it wins in a sheet that lists it first (ADR-0410).
 */
export const NOTE_FACE_CSS: string =
  `:root .nui-note :is(.nui-note-text, .nui-note-heading) { font-family: var(${NOTE_PROSE_FONT_TOKEN}, var(--font-sans)); }`;
