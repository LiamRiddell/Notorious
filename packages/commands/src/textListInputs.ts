/**
 * @module
 * The inputs and keys of the text list and Markdown view commands (#170, #203, #1839): the list
 * `app.text.list` makes, the Markdown `app.text.markdown` writes into a note, and the keys of both,
 * kept apart from the other view commands so that file stays within its size.
 */
import type { KeyBinding } from "./keyBindings.ts";
import { object, oneOf } from "./schema.ts";

/**
 * The input of `app.text.list`: the list to make the lines, or to make them plain again.
 */
export const TEXT_LIST_INPUT = object({
  list: oneOf(["bullet", "ordered", "check"] as const, "The list: bullet, ordered or check"),
});

/**
 * The keys that make a list while a text block or a note is edited (#170, #1839), a design tool's:
 * Ctrl with Shift and 8 for bullets, Ctrl with Shift and 7 for numbers; and the reference
 * whiteboard's doc keys, Ctrl+Alt with 4 for bullets, 5 for numbers and 6 for a checklist
 * (ADR-0467); and Ctrl with Shift and 9 for a checklist, the last key of the text bar's list run
 * (K4, #1740).
 */
export const TEXT_LIST_KEYS: readonly KeyBinding[] = [
  { keys: "Ctrl+Shift+8", when: "editing", input: { list: "bullet" } },
  { keys: "Ctrl+Shift+7", when: "editing", input: { list: "ordered" } },
  { keys: "Ctrl+Shift+9", when: "editing", input: { list: "check" } },
  { keys: "Ctrl+Alt+4", when: "editing", input: { list: "bullet" } },
  { keys: "Ctrl+Alt+5", when: "editing", input: { list: "ordered" } },
  { keys: "Ctrl+Alt+6", when: "editing", input: { list: "check" } },
];

/**
 * The Markdown a note's toolbar writes into its text (#203, ADR-0121): `bold`, `italic`,
 * `strike` and `code` wrap the selection in `**`, `*`, `~~` or backticks (or take them away
 * when they are there), `link` writes `[text](url)`, `paragraph` and `heading1` to `heading3`
 * set the lines' `#` prefix, `bullet`, `ordered` and `check` the lines' `- `, `1. ` or `- [ ] `
 * marker, `quote` their `> ` prefix, and `divider` puts a `---` line under the caret's line.
 */
export const MARKDOWN_FORMATS = Object.freeze(
  [
    "bold",
    "italic",
    "strike",
    "code",
    "link",
    "paragraph",
    "heading1",
    "heading2",
    "heading3",
    "bullet",
    "ordered",
    "check",
    "quote",
    "divider",
  ] as const,
);

/**
 * One Markdown format a note's toolbar writes.
 */
export type MarkdownFormat = (typeof MARKDOWN_FORMATS)[number];

/**
 * The input of `app.text.markdown`: the Markdown to write.
 */
export const TEXT_MARKDOWN_INPUT = object({
  format: oneOf(
    MARKDOWN_FORMATS,
    "The Markdown to write: bold, italic, strike, code, link, paragraph, heading1, heading2, " +
      "heading3, bullet, ordered, check, quote or divider",
  ),
});

/**
 * The keys that write Markdown in a note: inline code (#203), as a design tool's and a notes app's
 * Ctrl+E, and the reference whiteboard's doc keys (#1839, ADR-0467), Ctrl+Alt with 1 to 3 for
 * Heading 1 to 3 and 7 for a quote. The lists' Ctrl+Alt+4 to 6 are `app.text.list`'s, which a note
 * writes as Markdown.
 */
export const TEXT_MARKDOWN_KEYS: readonly KeyBinding[] = [
  { keys: "Ctrl+E", when: "editing", input: { format: "code" } },
  { keys: "Ctrl+Alt+1", when: "editing", input: { format: "heading1" } },
  { keys: "Ctrl+Alt+2", when: "editing", input: { format: "heading2" } },
  { keys: "Ctrl+Alt+3", when: "editing", input: { format: "heading3" } },
  { keys: "Ctrl+Alt+7", when: "editing", input: { format: "quote" } },
];
