/**
 * @module
 * The fake board's `board.connector.insert_block` (#45, #1901), as the core makes it: `along`, the
 * default, puts a block of the kind's default size centered between the line's ends, runs the
 * line to it and draws a second in the same style from it to the old end; `end` puts it 80 units
 * past the line's end in the line's direction and joins it, by a second connector from the end
 * block, or by moving a free end onto it. Kept apart from the fake board so that file shrinks.
 */
import { blockDefinition } from "@notorious/model/blocks";
import type { ConnectorTarget } from "@notorious/model/blocks";
import type { CommandDraft } from "./fakeBoard/commandDraft.ts";

/**
 * The draft's edits the insert is made of, handed in by the fake board that owns them.
 */
export interface DraftEdits {
  addToDraft(draft: CommandDraft, value: unknown): string | undefined;
  reconnectInDraft(
    draft: CommandDraft,
    input: Readonly<Record<string, unknown>>,
  ): string | undefined;
  connectInDraft(draft: CommandDraft, input: Readonly<Record<string, unknown>>): string | undefined;
}

/**
 * The gap between a line's end and a block added past it, in board units.
 */
const END_GAP = 80;

/**
 * An id no block or connector on the draft holds, from `prefix`.
 */
function freeId(draft: CommandDraft, prefix: string): string {
  let count = 1;
  while (draft.blocks.has(`${prefix}${count}`) || draft.connectors.has(`${prefix}${count}`)) {
    count++;
  }
  return `${prefix}${count}`;
}

/**
 * Where an end of a line lies: its block's middle, or its free point.
 */
function endPlace(draft: CommandDraft, target: ConnectorTarget) {
  if (typeof target !== "string") return target;
  const block = draft.blocks.get(target);
  return block === undefined ? undefined : { x: block.x + block.w / 2, y: block.y + block.h / 2 };
}

/**
 * Puts a block into a connector at `input.place`, as one edit of the draft; the refusal's words,
 * or undefined when it is done.
 */
export function insertInDraft(
  draft: CommandDraft,
  input: Readonly<Record<string, unknown>>,
  edits: DraftEdits,
): string | undefined {
  const line = typeof input["id"] === "string" ? draft.connectors.get(input["id"]) : undefined;
  const definition = typeof input["kind"] === "string" ? blockDefinition(input["kind"]) : undefined;
  if (line === undefined) return "no such connector";
  if (definition === undefined || definition.canContain) return "bad_block";
  const from = endPlace(draft, line.from);
  const to = endPlace(draft, line.to);
  if (from === undefined || to === undefined) return "no such block";
  const { w, h } = definition.defaultSize;
  const id = freeId(draft, "inserted");
  // `along` centers the block between the ends; `end` steps past the end, clear of its block.
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  const toward = length > 0 ? { x: (to.x - from.x) / length, y: (to.y - from.y) / length } : {
    x: 1,
    y: 0,
  };
  const held = typeof line.to === "string" ? draft.blocks.get(line.to) : undefined;
  const step = (held === undefined ? 0 : Math.max(held.w, held.h) / 2) + END_GAP +
    Math.max(w, h) / 2;
  const middle = input["place"] === "end"
    ? { x: to.x + toward.x * step, y: to.y + toward.y * step }
    : { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
  const block = {
    id,
    kind: definition.kind,
    x: Math.round(middle.x - w / 2),
    y: Math.round(middle.y - h / 2),
    w,
    h,
    title: definition.defaultTitle([]),
  };
  const added = edits.addToDraft(draft, block);
  if (added !== undefined) return added;
  if (input["place"] === "end") {
    // A free end moves onto the block; an end block gets a connector in the line's style.
    return typeof line.to !== "string"
      ? edits.reconnectInDraft(draft, { id: line.id, end: "to", block: id })
      : edits.connectInDraft(draft, {
        id: freeId(draft, "c"),
        from: line.to,
        to: id,
        style: { shape: "straight", ...line.style },
      });
  }
  return edits.reconnectInDraft(draft, { id: line.id, end: "to", block: id }) ??
    edits.connectInDraft(draft, {
      id: freeId(draft, "c"),
      from: id,
      to: line.to,
      ...(line.toAnchor === undefined ? {} : { toAnchor: line.toAnchor }),
      style: { shape: "straight", ...line.style },
    });
}
