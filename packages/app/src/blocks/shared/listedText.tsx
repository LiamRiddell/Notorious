/**
 * @module
 * A text block's text with its lists (#170, ADR-0121): with no list lines, the marked text as it
 * always was; with some, each line drawn as a row of its own, a list line indented by its level
 * after its bullet or number, as the editor draws it, so a card and its edit look alike. The
 * markers are drawn beside the text, never part of it, and hidden from screen readers, which read
 * the text. A checklist line (#1740) draws its box as a checkbox the kit sizes by the text: at rest
 * a press on it asks `onCheck` for the line, which runs `board.text.check`, one change and one undo
 * step; with no `onCheck` (a preview, a card under an edit) the box is drawn and takes no press.
 */
import type { CSSProperties, ReactNode } from "react";
import {
  type LineFormat,
  lineStarts,
  listItems,
  listMarker,
  type TextMark,
} from "@notorious/model/blocks";
import { PARAGRAPH_LOOK } from "./cardStyle.ts";
import { translate } from "../../language.ts";
import { MarkedText } from "./markedText.tsx";

/**
 * The props of a listed text: the text, its marks and its list lines.
 */
export interface ListedTextProps {
  readonly text: string;
  readonly marks?: readonly TextMark[] | undefined;
  readonly lines?: readonly LineFormat[] | undefined;
  /**
   * What a press on a checklist line's box asks: the line, counted from 0. Left out, the boxes
   * only show their state.
   */
  readonly onCheck?: ((line: number) => void) | undefined;
}

/**
 * How far one level indents a list line, in the text's own size, as in the editor.
 */
const LEVEL_EM = 1.5;

/**
 * Where a list line's marker sits: in the space its indent leaves before the text.
 */
const MARKER: CSSProperties = {
  display: "inline-block",
  width: `${LEVEL_EM}em`,
  marginInlineStart: `-${LEVEL_EM}em`,
  textAlign: "center",
  fontVariantNumeric: "tabular-nums",
};

/**
 * The box of a checklist line: a checkbox the text's size, which a press turns on or off. The
 * press is the box's, never the block's: it is not a drag, a selection or the start of an edit.
 */
function CheckBox(
  props: { readonly checked: boolean; readonly line: number; readonly onCheck: Check | undefined },
): ReactNode {
  const { checked, line, onCheck } = props;
  return (
    <span
      className="nui-text-check"
      role="checkbox"
      aria-checked={checked}
      aria-label={translate("board.checkItem")}
      data-checked={checked ? "true" : "false"}
      data-readonly={onCheck === undefined ? "true" : undefined}
      onPointerDown={onCheck === undefined ? undefined : (event) => {
        event.preventDefault();
        event.stopPropagation();
        onCheck(line);
      }}
    />
  );
}

/**
 * What a press on a box asks of the text.
 */
type Check = (line: number) => void;

/**
 * A text drawn with its marks and, line by line, its lists.
 */
export function ListedText(props: ListedTextProps): ReactNode {
  const { text, marks, lines, onCheck } = props;
  if (lines === undefined || lines.length === 0) return <MarkedText text={text} marks={marks} />;
  const starts = lineStarts(text);
  const items = listItems(lines, starts.length);
  return starts.map((start, line) => {
    const end = (starts[line + 1] ?? text.length + 1) - 1;
    // An empty line keeps its height with a character that draws nothing.
    const content = end > start
      ? <MarkedText text={text.slice(0, end)} marks={marks} from={start} />
      : "\u200B";
    const item = items[line] ?? null;
    if (item === null) return <div key={start} style={PARAGRAPH_LOOK}>{content}</div>;
    if (item.list === "check" || item.list === "checked") {
      return (
        <div
          key={start}
          data-list={item.list}
          style={{ ...PARAGRAPH_LOOK, paddingInlineStart: `${(item.indent + 1) * LEVEL_EM}em` }}
        >
          <span style={MARKER}>
            <CheckBox checked={item.list === "checked"} line={line} onCheck={onCheck} />
          </span>
          <span className="nui-text-check-label">{content}</span>
        </div>
      );
    }
    return (
      <div
        key={start}
        data-list={item.list}
        style={{ ...PARAGRAPH_LOOK, paddingInlineStart: `${(item.indent + 1) * LEVEL_EM}em` }}
      >
        <span aria-hidden="true" style={MARKER}>{listMarker(item)}</span>
        {content}
      </div>
    );
  });
}
