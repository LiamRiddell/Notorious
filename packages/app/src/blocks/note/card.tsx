/**
 * @module
 * A note's card as the kit draws it: the kit's Note with its heading, its rows (each line Solve
 * worked out with its result at the right) and the Total strip. Its rows are read from its text
 * only when the text or the results change, never when the card moves or is selected. Its
 * expression lines are colored by the kit's tokenizer, and by Solve's own categories once the
 * note's Solve worker has said them while the Solve plugin is on (ADR-0164,
 * `@notorious/plugin-solve`). On the board its title is the block header above the card, so
 * the card draws no header row of its own (`boardHeader.tsx`); collapsed, it is its summary
 * strip: the chevron and the answer the note would tell you at a glance. Its rows show the note's
 * own states (#1875): the lines a find matched on `warning-soft`, the lines that changed while it
 * was at rest on `assistant-soft` for 4 seconds, and a result cross fading as it changes
 * (`noteLineStates.tsx`).
 */
import { Fragment, memo, type ReactNode, useContext, useEffect, useMemo, useReducer } from "react";
import { foldedSummary, foldedTitle, NOTE } from "@notorious/model/blocks";
import { Nui } from "@notorious/ui/kit";
import { UnderHeader } from "../shared/boardHeader.tsx";
import { cardStyle } from "../shared/cardStyle.ts";
import { noteTotalLabel } from "../shared/cardWords.ts";
import type { CardBodyProps } from "../shared/contract.ts";
import type { RestingNotes } from "../shared/notePart.ts";
import { BoardCallContext, useNotePart } from "../shared/noteParts.ts";
import { type ColorSpan, linePieces } from "./kitColors.ts";
import { FindMarksContext, type LineMatch, lineMatches } from "../shared/findMarks.ts";
import { type NoteRow, noteRows, shownTotal } from "./noteRows.ts";
import { SwappedResult, useChangedRows } from "./noteLineStates.tsx";
import { headingRow, proseRow } from "./markdownRows.tsx";
import { type CheckLine, useCheckLine } from "../shared/checkLine.ts";

/**
 * The colors of a line reading `text`, or undefined while there are none but the kit's.
 */
type ColorsOf = (text: string) => readonly ColorSpan[] | undefined;

/**
 * A line's expression colored by `spans`, in the kit's own highlight markup; undefined when there
 * are none, so the kit colors it as before.
 */
function coloredExpression(text: string, spans: readonly ColorSpan[] | undefined): ReactNode {
  if (spans === undefined || spans.length === 0) return undefined;
  const pieces = linePieces(text, spans);
  return (
    <code className="nui-code" data-slot="highlight">
      {pieces.map((piece, index) =>
        piece.color === null
          ? piece.text
          : <span key={index} className={`nui-hl-${piece.color}`}>{piece.text}</span>
      )}
    </code>
  );
}

/**
 * The states of a note's rows (#1875): how a find marks each and which changed a moment ago.
 */
interface RowStates {
  readonly matches: readonly LineMatch[];
  readonly changed: ReadonlySet<number>;
}

/**
 * A prose row's or a heading's state attributes, which the kit reads as it reads a line's.
 */
function stateAttributes(states: RowStates, index: number): Record<`data-${string}`, string> {
  const match = states.matches[index];
  return {
    ...(match === undefined ? {} : { "data-matched": match }),
    ...(states.changed.has(index) ? { "data-changed": "true" } : {}),
  };
}

/**
 * The kit's parts for a note's rows, each expression colored by `colorsOf` where it can be, and
 * each row marked with its states.
 */
function rowParts(
  rows: readonly NoteRow[],
  colorsOf: ColorsOf,
  states: RowStates,
  onCheck: CheckLine,
): ReactNode[] {
  return rows.map((row, index) => {
    if (row.kind === "heading") {
      return row.parsed === undefined
        ? (
          <Nui.NoteHeading key={index} {...stateAttributes(states, index)}>
            {row.text}
          </Nui.NoteHeading>
        )
        : <Fragment key={index}>{headingRow(row.parsed, stateAttributes(states, index))}</Fragment>;
    }
    if (row.kind === "text") {
      return row.parsed === undefined
        ? <Nui.NoteText key={index} {...stateAttributes(states, index)}>{row.text}</Nui.NoteText>
        : (
          <Fragment key={index}>
            {proseRow(row.parsed, row.line, stateAttributes(states, index), onCheck)}
          </Fragment>
        );
    }
    const colored = coloredExpression(row.text, colorsOf(row.text));
    const match = states.matches[index];
    return (
      <Nui.NoteLine
        key={index}
        {...(colored === undefined ? { expr: row.text } : { children: colored })}
        {...(row.result === undefined ? {} : { result: <SwappedResult value={row.result} /> })}
        {...(row.error === undefined ? {} : { error: row.error })}
        {...(match === undefined ? {} : { matched: match })}
        {...(states.changed.has(index) ? { changed: true } : {})}
      />
    );
  });
}

/**
 * No rows, one array for every collapsed card.
 */
const NO_ROWS: readonly NoteRow[] = Object.freeze([]);

/**
 * The board's store of a plugin's colors for notes at rest, wanting the rows of note `note` and
 * drawing the card again as their colors come; null while no plugin that colors notes is on, or
 * where the board gives no way to ask (the kit's colors stay). New results may define or drop a
 * name, which a lone name's color hangs on, so they let go of those colors first.
 */
function useRestingColors(note: string, rows: readonly NoteRow[]): RestingNotes | null {
  const call = useContext(BoardCallContext);
  const part = useNotePart();
  const store = useMemo(
    () => call === null || part === undefined ? null : part.resting(call),
    [call, part],
  );
  const [, drawAgain] = useReducer((count: number) => count + 1, 0);
  useEffect(() => store?.subscribe(note, drawAgain), [store, note]);
  useEffect(() => {
    store?.forgetNamed(note);
    store?.want(note, rows);
  }, [store, note, rows]);
  return store;
}

/**
 * A note's height on the page (ADR-0087): at least its stored height, which its handles set,
 * and taller when its content needs it; a folded note is only its header.
 */
export function noteHeight(block: Pick<CardBodyProps["block"], "h" | "collapsed">): {
  minHeight?: number;
} {
  if (block.collapsed || !Number.isFinite(block.h) || block.h <= 0) return {};
  return { minHeight: block.h };
}

/**
 * The note's read-only card. Its Total strip shows the line labeled `Total:`, else the Total its
 * Solve worker worked out (ADR-0165). Collapsed, its header names it from its text when it has no
 * title and shows its Total, else its last result (`foldedHeader.ts`, #770).
 */
export const NoteCard = memo(function NoteCard(props: CardBodyProps): ReactNode {
  const { block, results } = props;
  const note = useMemo(() => noteRows(block.text, results), [block.text, results]);
  const total = shownTotal(note, props.total);
  // A collapsed card draws no lines, so it asks about none.
  const colors = useRestingColors(block.id, block.collapsed ? NO_ROWS : note.rows);
  const title = useMemo(
    () => block.collapsed ? foldedTitle(block.title, block.text) : block.title,
    [block.collapsed, block.title, block.text],
  );
  const find = useContext(FindMarksContext);
  const matches = useMemo(
    () => lineMatches(note.rows.map((row) => row.text), block.id, find),
    [note.rows, block.id, find],
  );
  const changed = useChangedRows(note.rows);
  const blockId = block.id;
  // A press on a checklist box runs the command an agent calls, one change, one undo step.
  const onCheck = useCheckLine(blockId);
  const summary = useMemo(
    () => block.collapsed && total === undefined ? foldedSummary(results) : undefined,
    [block.collapsed, total, results],
  );
  return (
    <UnderHeader folded={block.collapsed}>
      <Nui.Note
        title={title}
        width={block.w}
        style={{ ...cardStyle(NOTE, block.style), ...noteHeight(block) }}
        variant={note.solve ? "solve" : "text"}
        collapsed={block.collapsed}
        onToggle={() => {}}
        {...(total === undefined ? {} : { total, totalLabel: noteTotalLabel() })}
        {...(summary === undefined ? {} : { summary })}
        {...(block.collapsed && props.activity === true ? { activity: true } : {})}
      >
        {rowParts(
          note.rows,
          (text) => colors?.colors(block.id, text),
          { matches, changed },
          onCheck,
        )}
      </Nui.Note>
    </UnderHeader>
  );
});
