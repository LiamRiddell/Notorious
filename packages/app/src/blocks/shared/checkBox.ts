/**
 * @module
 * A note's task item as the editor draws it (#1740): its `- [ ]` replaced by a box that a press
 * turns on and off, the characters staying in the text. The press writes the `x` or a space between
 * the brackets, one step of the note's undo, so the text is the only copy of the state.
 */
import { Decoration, type EditorView, WidgetType } from "./codemirrorView.ts";
import {
  checkMarkAt,
  MARKDOWN_LEVEL,
  type MarkdownItem,
  MAX_INDENT,
} from "@notorious/model/blocks";
import { codemirrorNow } from "../../codemirror/host.ts";
import { translate } from "../../language.ts";

/**
 * A task item of a note's line: its list item (the marker through its box), where its `- [ ]`
 * ends and whether it is done.
 */
export interface TaskItem {
  readonly item: MarkdownItem;
  readonly end: number;
  readonly checked: boolean;
}

/**
 * The task item a line is (`- [ ] ` or `- [x] `), or null.
 */
export function taskOf(line: string): TaskItem | null {
  const mark = checkMarkAt(line);
  if (mark === -1) return null;
  const item: MarkdownItem = {
    indent: Math.min(MAX_INDENT, Math.floor((mark - 3) / MARKDOWN_LEVEL)),
    list: "bullet",
    marker: mark - 3,
    text: Math.min(line.length, mark + 3),
    number: null,
  };
  return { item, end: mark + 2, checked: line.charAt(mark) !== " " };
}

/**
 * A task item's box drawn in place of its `- [ ]`, which stays in the text: a press on it turns
 * the one character between the brackets into `x` or a space, one step of the note's undo.
 */
class CheckWidget extends WidgetType {
  readonly #checked: boolean;

  constructor(checked: boolean) {
    super();
    this.#checked = checked;
  }

  override eq(other: WidgetType): boolean {
    return other instanceof CheckWidget && other.#checked === this.#checked;
  }

  override ignoreEvent(): boolean {
    return false;
  }

  toDOM(view: EditorView): HTMLElement {
    const box = document.createElement("span");
    box.className = "nui-text-check";
    box.setAttribute("role", "checkbox");
    box.setAttribute("aria-checked", this.#checked ? "true" : "false");
    box.setAttribute("aria-label", translate("board.checkItem"));
    box.dataset["checked"] = this.#checked ? "true" : "false";
    box.addEventListener("mousedown", (event) => {
      event.preventDefault();
      const mark = view.posAtDOM(box) + 3;
      // A box drawn before a change that moved it is left alone.
      if (!/^[ xX]$/.test(view.state.sliceDoc(mark, mark + 1))) return;
      view.dispatch({
        changes: { from: mark, to: mark + 1, insert: this.#checked ? " " : "x" },
        annotations: codemirrorNow().commands.isolateHistory.of("full"),
        userEvent: "format",
      });
    });
    return box;
  }
}

/**
 * Where a task item's box is drawn: the range of its `- [ ]` in the line, where the line's text
 * starts after it, and the decoration that draws the box.
 */
export interface CheckBoxPlace {
  readonly from: number;
  readonly to: number;
  readonly text: number;
  readonly box: Decoration;
}

/**
 * The decoration that draws a task item's box over its `- [ ]`; null for a line that is no task
 * item.
 */
export function checkDecoration(line: string): CheckBoxPlace | null {
  const task = taskOf(line);
  if (task === null) return null;
  const box = Decoration.replace({ widget: new CheckWidget(task.checked) });
  return { from: task.item.marker, to: task.end, text: task.item.text, box };
}
