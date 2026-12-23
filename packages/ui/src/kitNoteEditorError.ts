/**
 * @module
 * Where an unanswerable line's message sits while its note is edited (#3975), which the kit's build
 * does not carry yet. The kit draws every result the app inserts after an edited line as a float
 * at the line's end that never wraps (`.nui-note__result`), and gives it half the line as its
 * greatest width. A percentage of a width that depends on the float is no limit when the browser
 * works out how wide the editor must be, so the whole of a long message, as one line, became the
 * editor's least width: the editor grew wider than its note, every answer was cut off at the
 * note's edge and a scrollbar ran under the last line. A message is now what the note draws when
 * it is read (`.nui-note-line__message`): its own row under the line, the full width, in the
 * danger color, wrapped, so the edit draws what reading draws and never widens the editor. An
 * answer stays a float at the line's end.
 *
 * ```mermaid
 * flowchart LR
 *   ANSWER["Answer: float at the line's end, one line"] --> SAME["Unchanged"]
 *   MESSAGE["Message: data-error"] --> ROW["Its own row under the line, wrapped, full width"]
 *   ROW --> FITS["The editor is as wide as its note"]
 * ```
 */

/**
 * The message's own row: a full width box under the line's text instead of a float, wrapped where
 * it must, with no limit of half the line to be miscounted. It is an inline box, not a block, so
 * the line's closing break ends its row and leaves no empty row under the message. Written one step more specific than the kit's
 * rule (ADR-0410).
 */
export const NOTE_EDITOR_ERROR_CSS: string =
  ":root .nui-note .nui-note__editor .nui-note__result[data-error] { float: none; display: inline-block; width: 100%; vertical-align: top; max-width: none; padding-inline-start: 0; white-space: normal; overflow: visible; text-overflow: clip; overflow-wrap: anywhere; }";
