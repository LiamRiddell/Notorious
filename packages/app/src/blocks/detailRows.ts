/**
 * @module
 * Info, the submenu on a selection (#227, ADR-0226): who made the block and who last changed it,
 * each with the time, and a row that copies its id. The names and times are the server's stamps,
 * read from the blocks as the board holds them; a block written before stamps says Unknown. A
 * selection of several blocks says how many there are of each kind, and its row copies every id.
 * The rows only read, so another writer's hold leaves them as they are.
 *
 * ```mermaid
 * flowchart LR
 *   BLOCK["One block: created, edited stamps"] --> ROWS["Created by Ana (time), Last edited by Agent: Scout (time), Copy id"]
 *   MANY["Several blocks"] --> COUNTS["Stickies 3, Notes 2, Copy ids"]
 * ```
 */
import { authorLabel, type BlockAuthor, type BlockStamp } from "@notorious/model/blocks";
import { type MessageId, translate } from "./shared/worded.ts";
import { filterLabel, selectionKinds } from "./selectionFilter.ts";
import type { MenuRow, SceneBlock } from "./shared/contract.ts";

/**
 * The submenu's id, and the row of the copy command in it.
 */
export const DETAILS_ID = "info";

/**
 * What the dimmed lines of information nominally do; they are disabled, so nothing runs.
 */
const COPY_ID = { command: "app.selection.copy_id", input: {} } as const;

/**
 * What a time that is not a date reads as, in the language shown.
 */
export function unknownTime(): string {
  return translate("info.noTime");
}

/**
 * A stamp's time in UTC to the minute, `2026-10-16 03:13 UTC`, the same on every machine; the
 * words for a time outside the years 0 to 9999, which no clock of ours has told.
 */
export function stampTime(at: number): string {
  const date = new Date(at);
  // A year outside 0 to 9999 prints with a sign and more digits, so it is no time to show.
  const year = date.getUTCFullYear();
  if (!Number.isFinite(year) || year < 0 || year > 9999) return unknownTime();
  return `${date.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

/**
 * One "made by" or "changed by" row: the writer in the label and the time under it, dimmed as a
 * line of information that does nothing when pressed. A missing stamp says Unknown.
 */
function stampRow(id: string, lead: MessageId, stamp: BlockStamp | undefined): MenuRow {
  const author: BlockAuthor | undefined = stamp === undefined
    ? undefined
    : { kind: stamp.kind, name: stamp.name };
  return {
    id,
    label: translate(lead, { author: authorLabel(author) }),
    disabled: stamp === undefined ? unknownTime() : stampTime(stamp.at),
    does: COPY_ID,
  };
}

/**
 * The row that copies the ids of the selection to the clipboard.
 */
function copyIdRow(count: number): MenuRow {
  return {
    id: "info-copy-id",
    label: translate(count === 1 ? "info.copyId" : "info.copyIds"),
    does: COPY_ID,
  };
}

/**
 * The counts of the selection's kinds as a line, "Stickies 3, Notes 2".
 */
export function kindsLine(blocks: readonly SceneBlock[]): string {
  return selectionKinds(blocks).map((entry) => filterLabel(entry.kind, entry.count)).join(", ");
}

/**
 * The Info submenu for `blocks`, or null for an empty selection.
 */
export function detailsMenuRow(blocks: readonly SceneBlock[]): MenuRow | null {
  const [only, ...others] = blocks;
  if (only === undefined) return null;
  const items = others.length === 0
    ? [
      stampRow("info-created", "info.createdBy", only.created),
      stampRow("info-edited", "info.editedBy", only.edited),
      copyIdRow(1),
    ]
    : [
      {
        id: "info-kinds",
        label: translate("info.blocks", { count: blocks.length }),
        disabled: kindsLine(blocks),
        does: COPY_ID,
      },
      copyIdRow(blocks.length),
    ];
  return { id: DETAILS_ID, label: translate("info.title"), icon: "info", does: { items } };
}
