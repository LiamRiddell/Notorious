/**
 * @module
 * What the find bar's Replace and Replace all ask of the board, and how the answer is said
 * (#1252). Both are the registered command `board.text.replace`, so a person's click and an
 * agent's tool call do the same thing:
 *
 * - Replace all asks for every occurrence on the board, narrowed to the family the bar looks in.
 * - Replace asks for the first occurrence, in the current match or, when none is current, in the
 *   first match that holds the words; the blocks are named in the order the bar steps through
 *   them, from the current one on and then round to the start, so a match the index found by a
 *   near spelling, which holds no occurrence of the exact words, is passed over.
 * - The words are read as the bar shows them, and the command refuses nothing a person can type
 *   except a replacement that is hidden text.
 *
 * ```mermaid
 * flowchart LR
 *   BAR["Replace, Replace all"] --> INPUT["replaceInput: words, options, family, ids"]
 *   INPUT --> COMMAND["board.text.replace: one change, one undo step"]
 *   COMMAND --> OUTCOME["replaced and skipped"]
 *   OUTCOME --> WORDS["replaceMessage: what changed, what was left and why"]
 * ```
 */
import {
  type FindFilter,
  MAX_REPLACEMENT,
  REPLACE_FILTERS,
  type ReplaceInput,
} from "@notorious/commands";
import { blockDefinition, isBlockKind } from "@notorious/model/blocks";
import type { SkippedItem } from "@notorious/protocol";
import { translate } from "./language.ts";
import type { FindView, FoundBlock, ReplaceOutcome } from "./boardFind.ts";

/**
 * How many skipped blocks the status line names before it says "and N more".
 */
export const NAMED_SKIPPED = 3;

/**
 * Whether a replace can change what the bar looks in: all content and the families that hold
 * words a person typed. Links and images are found but not replaced.
 */
export function canReplaceIn(filter: FindFilter): boolean {
  return filter === "all" || REPLACE_FILTERS.includes(filter);
}

/**
 * The matches in the order Replace tries them: from the current one to the last, then round from
 * the first to the one before it. With none current, the list as it is.
 */
export function replaceOrder(
  matches: readonly FoundBlock[],
  current: number | null,
): readonly FoundBlock[] {
  if (current === null || current <= 0 || current >= matches.length) return matches;
  return [...matches.slice(current), ...matches.slice(0, current)];
}

/**
 * The command input for Replace all (`all`) or Replace, from what the bar shows; null when there
 * is nothing to ask: no words, a family a replace does not change, or for Replace no match.
 */
export function replaceInput(view: FindView, all: boolean): ReplaceInput | null {
  if (view.query.trim() === "" || !canReplaceIn(view.filter)) return null;
  const replacement = view.replacement.slice(0, MAX_REPLACEMENT);
  const base = {
    find: view.query,
    replace: replacement,
    ...(view.matchCase ? { matchCase: true } : {}),
    ...(view.wholeWord ? { wholeWord: true } : {}),
    ...(view.filter === "all" ? {} : { types: [view.filter] }),
  };
  if (all) return base;
  const ids = replaceOrder(view.matches, view.current).map((match) => match.id);
  return ids.length === 0 ? null : { ...base, first: true, ids };
}

/**
 * One item a replace left alone, as a phrase: "a note locked by Ana", "a sticky held by Ben",
 * "a shape the replacement would make too long".
 */
export function skippedPhrase(item: SkippedItem): string {
  const noun = item.kind === "connector"
    ? translate("fnd.aConnector")
    : isBlockKind(item.kind)
    ? blockDefinition(item.kind)?.noun.indefinite ?? translate("fnd.aBlock")
    : translate("fnd.aBlock");
  const hasName = item.by !== undefined;
  return translate("fnd.skippedOne", {
    noun,
    reason: item.reason,
    who: hasName ? "yes" : "no",
    name: item.by?.name ?? "",
  });
}

/**
 * What a replace did, in a sentence for the status line: how much changed, and which blocks it
 * left alone and why, the first few by name.
 */
export function replaceMessage(outcome: ReplaceOutcome): string {
  const { occurrences, items, skipped } = outcome.replaced;
  const head = items === 0
    ? translate("fnd.replacedNone")
    : translate("fnd.replacedCount", { occurrences, items });
  if (skipped === 0) return head;
  const named = outcome.skipped.slice(0, NAMED_SKIPPED).map(skippedPhrase).join(", ");
  const more = skipped - Math.min(NAMED_SKIPPED, outcome.skipped.length);
  return `${head} ${translate("fnd.leftAlone", { named, more })}`;
}
