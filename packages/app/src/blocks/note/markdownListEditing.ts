/**
 * @module
 * A note's Markdown lists while it is edited (#170, ADR-0121). The text stays Markdown: `- ` and
 * `* ` are drawn as their level's bullet, numbers as typed, and a task item's `- [ ]` as a box
 * that a press turns on and off (#1740). Enter on an item starts the next one
 * at its level (the next number for a numbered item), and on an empty item takes the marker away,
 * ending the list. Tab and Shift+Tab move an item between levels by the note's two spaces, four
 * levels below the first at most (indentLines.ts).
 */
import { EditorSelection, type EditorState } from "@codemirror/state";
import type { TransactionSpec } from "@codemirror/state";
import { Decoration, WidgetType } from "../shared/codemirrorView.ts";
import { listMarker, type MarkdownItem, markdownItem } from "@notorious/model/blocks";
import { taskOf } from "../shared/checkBox.ts";

export { checkDecoration } from "../shared/checkBox.ts";

/**
 * What Enter does in a note's list item with nothing selected and the caret past its marker: on
 * an empty item, the marker and its indent go, ending the list; on any other, a new line starts
 * with the same indent and marker, a numbered item's number one more, and a task item's next line
 * an open task item (#1740). Null anywhere else, so Enter breaks the line as it does.
 */
export function continueMarkdownList(state: EditorState): TransactionSpec | null {
  const selection = state.selection.main;
  if (!selection.empty) return null;
  const line = state.doc.lineAt(selection.head);
  // A task item continues as a list item whose marker takes in its box.
  const task = taskOf(line.text);
  const item = task === null ? markdownItem(line.text) : task.item;
  if (item === null || selection.head < line.from + item.text) return null;
  // An empty item ends the list: the line is cleared.
  if (line.text.slice(item.text).trim() === "") {
    return {
      changes: { from: line.from, to: line.to },
      selection: EditorSelection.cursor(line.from),
      userEvent: "delete",
    };
  }
  // The next line has the same marker, a task item's box open and a number one more.
  const marker = task === null
    ? line.text.slice(item.marker, item.text - 1)
    : `${line.text.charAt(item.marker)} [ ]`;
  const next = item.number === null ? marker : `${item.number + 1}${marker.slice(-1)}`;
  const insert = `\n${" ".repeat(item.marker)}${next} `;
  return {
    changes: { from: selection.head, insert },
    selection: EditorSelection.cursor(selection.head + insert.length),
    scrollIntoView: true,
    userEvent: "input",
  };
}

/**
 * A bullet drawn in place of a note's `-` or `*`, which stays in the text.
 */
class BulletWidget extends WidgetType {
  readonly #bullet: string;

  constructor(bullet: string) {
    super();
    this.#bullet = bullet;
  }

  override eq(other: WidgetType): boolean {
    return other instanceof BulletWidget && other.#bullet === this.#bullet;
  }

  toDOM(): HTMLElement {
    const bullet = document.createElement("span");
    bullet.className = "cm-markdown-bullet";
    bullet.textContent = this.#bullet;
    return bullet;
  }
}

/**
 * The decoration that draws a note's bulleted item's bullet over its `-` or `*`, or null for a
 * numbered item, whose number is drawn as typed.
 */
export function bulletDecoration(item: MarkdownItem): Decoration | null {
  if (item.list !== "bullet") return null;
  const shown = listMarker({ list: "bullet", indent: item.indent, number: 0 });
  return Decoration.replace({ widget: new BulletWidget(shown) });
}
