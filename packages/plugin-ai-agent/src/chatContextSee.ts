/**
 * @module
 * What the See popover says (agent chat step 5, section 5.21): the lines are made from the same
 * chips and the same send context `app.chat.send` will send, so what the person reads is what goes
 * and what the run may do. A line is data; `seeLineText` says it in the language shown. A test
 * holds the counts in the lines to the ids in the send context for every combination of chips.
 */
import type { AiAgentTranslate } from "./aiAgentWords.ts";
import {
  type ContextChipData,
  type ContextInput,
  type DerivedContext,
  FRAME_CHIPS,
  type KindCount,
} from "./chatContext.ts";
import { kindsText } from "./chatContextWords.ts";

/**
 * One line of the popover, as data.
 */
export type SeeLine =
  | { readonly tag: "nothing" }
  | {
    readonly tag: "selection";
    readonly sent: number;
    readonly left: number;
    readonly kinds: readonly KindCount[];
  }
  | { readonly tag: "pinned"; readonly kinds: readonly KindCount[]; readonly count: number }
  | { readonly tag: "enclosure"; readonly kinds: readonly KindCount[] }
  | { readonly tag: "board"; readonly board: string; readonly count: number }
  | { readonly tag: "project"; readonly name: string }
  | { readonly tag: "vault"; readonly name: string }
  | { readonly tag: "change"; readonly board: string }
  | { readonly tag: "changeNone" }
  | { readonly tag: "read"; readonly vault: string }
  | { readonly tag: "readOther"; readonly board: string };

/**
 * The popover's three groups.
 */
export interface SeeGroups {
  readonly sent: readonly SeeLine[];
  readonly may: readonly SeeLine[];
}

/**
 * The lines of "Sent with your next message" for one chip, or none for a chip that sends nothing.
 */
function sentLines(chip: ContextChipData, input: ContextInput): readonly SeeLine[] {
  if (chip.warning) return [];
  if (chip.kind === "selection" && chip.live) {
    return [{ tag: "selection", sent: chip.sent, left: chip.total - chip.sent, kinds: chip.kinds }];
  }
  if (FRAME_CHIPS.has(chip.kind) && chip.live) return [{ tag: "enclosure", kinds: chip.kinds }];
  if (chip.kind === "board" && chip.live) {
    const board = input.board;
    return board === null ? [] : [{ tag: "board", board: board.name, count: board.blocks.length }];
  }
  if (chip.kind === "project" && chip.label.tag === "name") {
    return [{ tag: "project", name: chip.label.name }];
  }
  if (chip.kind === "vault" && chip.label.tag === "name") {
    return [{ tag: "vault", name: chip.label.name }];
  }
  if (chip.pinned && chip.sent > 0) {
    return [{ tag: "pinned", kinds: chip.kinds, count: chip.sent }];
  }
  return [];
}

/**
 * The popover's lines for the context a message would carry now.
 */
export function seeGroups(derived: DerivedContext, input: ContextInput): SeeGroups {
  // What goes: a line for each chip that sends something.
  const sent = derived.chips.flatMap((chip) => sentLines(chip, input));
  const { send } = derived;
  // What the run may do: change the board in scope, read the vault, ask for other boards.
  const may: SeeLine[] = [];
  const boardName = input.board?.name ?? "";
  may.push(
    send.board === null ? { tag: "changeNone" } : { tag: "change", board: boardName },
  );
  if (send.vault !== null) may.push({ tag: "read", vault: send.vault.name });
  for (const other of send.others) {
    const name = input.boards.get(other.board);
    if (name !== undefined) may.push({ tag: "readOther", board: name });
  }
  return { sent: sent.length === 0 ? [{ tag: "nothing" }] : sent, may };
}

/**
 * One line in words.
 */
export function seeLineText(line: SeeLine, translate: AiAgentTranslate): string {
  // One message per kind of line; the selection's says how many were left out when some were.
  switch (line.tag) {
    case "nothing":
      return translate("agentChat.see.nothing");
    case "selection": {
      const kinds = kindsText(line.kinds, translate);
      return line.left > 0
        ? translate("agentChat.see.selection", { sent: line.sent, left: line.left, kinds })
        : translate("agentChat.see.selectionAll", { kinds });
    }
    case "pinned":
      return translate("agentChat.see.pinned", { kinds: kindsText(line.kinds, translate) });
    case "enclosure":
      return translate("agentChat.see.frame", { kinds: kindsText(line.kinds, translate) });
    case "board":
      return translate("agentChat.see.board", { board: line.board, count: line.count });
    case "project":
      return translate("agentChat.see.project", { project: line.name });
    case "vault":
      return translate("agentChat.see.vault", { vault: line.name });
    case "change":
      return translate("agentChat.see.change", { board: line.board });
    case "changeNone":
      return translate("agentChat.see.changeNone");
    case "read":
      return translate("agentChat.see.read", { vault: line.vault });
    case "readOther":
      return translate("agentChat.see.readOther", { board: line.board });
  }
}
