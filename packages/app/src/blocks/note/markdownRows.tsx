/**
 * @module
 * A note's rows drawn as rendered Markdown on its card (#1742, note.md section 3): a heading of
 * level 1 to 3 with no `#`, prose with its bold, italic, strike, code and links, a blank line, a
 * list item with its bullet or number, a quote with its rule, a divider, and a checklist item with
 * its box. Every row is one 24 line, as the canvas's middle drawing sets it, so the 35% swap moves
 * no line. The box takes a press at rest: it runs `board.text.check`, the command an agent calls
 * as `board_text_check`, one undo step. The text is never changed by drawing it.
 */
import { Fragment, type ReactNode } from "react";
import type { MarkdownLine, MarkdownRun } from "@notorious/model/blocks";
import { itemMarker } from "./noteRows.ts";
import { checkItemName, type CheckLine } from "../shared/checkLine.ts";
import { Nui } from "@notorious/ui/kit";

export type { CheckLine };

/**
 * One run as elements: its marks nested, a link last so the whole run is the link.
 */
function runView(run: MarkdownRun, key: number): ReactNode {
  let view: ReactNode = run.text;
  if (run.code) view = <code>{view}</code>;
  if (run.strike) view = <s>{view}</s>;
  if (run.italic) view = <em>{view}</em>;
  if (run.bold) view = <strong>{view}</strong>;
  if (run.href !== null) {
    view = <a href={run.href} rel="noopener noreferrer" tabIndex={-1}>{view}</a>;
  }
  return <Fragment key={key}>{view}</Fragment>;
}

/**
 * A line's runs as one piece of content.
 */
export function runsView(runs: readonly MarkdownRun[]): ReactNode {
  return runs.map(runView);
}

/**
 * The box of a checklist item: a press on it turns the line on or off.
 */
function CheckBox(
  props: { readonly checked: boolean; readonly line: number; readonly onCheck: CheckLine },
): ReactNode {
  return (
    <span
      className="nui-note-check"
      role="checkbox"
      aria-checked={props.checked}
      aria-label={checkItemName()}
      data-checked={props.checked ? "true" : "false"}
      onPointerDown={(event) => {
        // The card draws over the board: a press on the box is the box's, never the note's.
        event.preventDefault();
        event.stopPropagation();
        props.onCheck(props.line);
      }}
    >
      <Nui.Icon name="check" size="xs" />
    </span>
  );
}

/**
 * The kit part for a prose row of any kind other than a heading, `attributes` being its states.
 */
export function proseRow(
  parsed: MarkdownLine,
  line: number | undefined,
  attributes: Record<`data-${string}`, string>,
  onCheck: CheckLine,
): ReactNode {
  const base = { ...attributes, "data-row": parsed.kind };
  if (parsed.kind === "blank") return <Nui.NoteText {...base} />;
  if (parsed.kind === "divider") return <Nui.NoteText {...base} role="separator" />;
  if (parsed.kind === "check" && line !== undefined) {
    const spaces = " ".repeat(parsed.indent * 2);
    return (
      <Nui.NoteText {...base} data-checked={parsed.checked === true ? "true" : "false"}>
        {spaces}
        <CheckBox checked={parsed.checked === true} line={line} onCheck={onCheck} />
        <span className="nui-note-check-label">{runsView(parsed.runs)}</span>
      </Nui.NoteText>
    );
  }
  const marker = parsed.kind === "bullet" || parsed.kind === "ordered"
    ? <span aria-hidden="true">{itemMarker(parsed)}</span>
    : null;
  return <Nui.NoteText {...base}>{marker}{runsView(parsed.runs)}</Nui.NoteText>;
}

/**
 * The kit part for a heading row.
 */
export function headingRow(
  parsed: MarkdownLine,
  attributes: Record<`data-${string}`, string>,
): ReactNode {
  const level = parsed.level === 0 ? 1 : parsed.level;
  return <Nui.NoteHeading level={level} {...attributes}>{runsView(parsed.runs)}</Nui.NoteHeading>;
}
