/**
 * @module
 * The chat context's words (agent chat step 5, section 8.2): a chip's label and the See popover's
 * lines are data (`chatContext.ts`, `chatContextSee.ts`); these functions say them in the language
 * shown, through the plugin's catalog, so a label is never built from English pieces. A name that
 * comes from the vault (a board, a project, the vault) is passed as an argument and drawn as text,
 * never read as markup, and a look-alike or script-shaped name is shown as typed.
 */
import type { AiAgentTranslate } from "./aiAgentWords.ts";
import type { ChipLabel, ContextChipData, KindCount } from "./chatContext.ts";
import { KNOWN_KINDS } from "./chatContextSource.ts";

/**
 * The message id of a count of each kind of block.
 */
export type KindWordId = Extract<Parameters<AiAgentTranslate>[0], `agentChat.kind.${string}`>;

/**
 * The words of each kind, by the kind's name; a map, so a kind named like a plain object's own
 * property finds nothing.
 */
const KIND_WORDS: ReadonlyMap<string, KindWordId> = new Map<string, KindWordId>([
  ["note", "agentChat.kind.note"],
  ["sticky", "agentChat.kind.sticky"],
  ["frame", "agentChat.kind.frame"],
  ["boardLink", "agentChat.kind.boardLink"],
  ["shape", "agentChat.kind.shape"],
  ["textBlock", "agentChat.kind.textBlock"],
  ["stroke", "agentChat.kind.stroke"],
  ["image", "agentChat.kind.image"],
  ["group", "agentChat.kind.group"],
  ["linkCard", "agentChat.kind.linkCard"],
  ["stamp", "agentChat.kind.stamp"],
  ["table", "agentChat.kind.table"],
  ["mermaid", "agentChat.kind.mermaid"],
  ["block", "agentChat.kind.block"],
]);

/**
 * The most distinct kinds named before the label says "N blocks" instead.
 */
export const MAX_NAMED_KINDS = 2;

/**
 * The message id that names a count of a kind of block; a kind this build does not know says "block".
 */
export function kindWord(kind: string): KindWordId {
  const word = KNOWN_KINDS.has(kind) ? KIND_WORDS.get(kind) : undefined;
  return word ?? "agentChat.kind.block";
}

/**
 * The kinds in words: "2 notes, 1 frame"; three or more kinds read "12 blocks".
 */
export function kindsText(kinds: readonly KindCount[], translate: AiAgentTranslate): string {
  if (kinds.length > MAX_NAMED_KINDS) {
    const count = kinds.reduce((sum, [, each]) => sum + each, 0);
    return translate("agentChat.chip.blocks", { count });
  }
  return kinds.map(([kind, count]) => translate(kindWord(kind), { count })).join(", ");
}

/**
 * A chip's label in words.
 */
export function chipLabel(label: ChipLabel, translate: AiAgentTranslate): string {
  // One message per shape of label, so no label is built from English pieces.
  switch (label.tag) {
    case "kinds": {
      const kinds = kindsText(label.kinds, translate);
      return label.board === undefined
        ? translate("agentChat.chip.selection", { kinds })
        : translate("agentChat.chip.onBoard", { kinds, board: label.board });
    }
    case "capped":
      return translate("agentChat.chip.capped", {
        sent: label.sent,
        total: label.total,
      });
    case "someRemoved":
      return translate("agentChat.chip.someRemoved", {
        kinds: kindsText(label.kinds, translate),
        count: label.count,
      });
    case "allRemoved":
      return translate("agentChat.chip.allRemoved");
    case "removedBoard":
      return translate("agentChat.chip.removedBoard");
    case "otherVault":
      return translate("agentChat.chip.otherVault");
    case "name":
      return label.name;
    case "boardCount":
      return translate("agentChat.chip.boardCount", { board: label.name, count: label.count });
    case "view":
      return translate("agentChat.chip.view");
  }
}

/**
 * The words the field's placeholder asks about: the selection when there is one, else the board,
 * the project, the vault; null when there is no chip to ask about.
 */
export function placeholderWords(
  chips: readonly ContextChipData[],
  translate: AiAgentTranslate,
): string | null {
  // The most specific thing the person has put in the context names what they are asking about.
  const live = (kind: ContextChipData["kind"]) => chips.find((chip) => chip.kind === kind);
  const selection = live("selection");
  if (selection !== undefined) {
    return translate("agentChat.placeholder.selection", {
      selection: chipLabel(selection.label, translate),
    });
  }
  const board = live("board");
  if (board !== undefined) {
    const name = board.label.tag === "boardCount"
      ? board.label.name
      : chipLabel(board.label, translate);
    return translate("agentChat.placeholder.board", { board: name });
  }
  const project = live("project");
  if (project !== undefined) {
    return translate("agentChat.placeholder.project", {
      project: chipLabel(project.label, translate),
    });
  }
  const vault = live("vault");
  return vault === undefined ? null : translate("agentChat.placeholder.vault", {
    vault: chipLabel(vault.label, translate),
  });
}
