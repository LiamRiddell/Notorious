/**
 * @module
 * The context an Ask an agent request carries: the blocks that were selected when it was made.
 * A selection can hold thousands of blocks, and a question about all of them cannot hand an
 * agent thousands of ids, so the request carries the first few and says how many were left out.
 * The agent run's input and the chat's context share this one rule.
 */

/**
 * The most block ids one request carries as context.
 */
export const MAX_ASK_CONTEXT = 100;

/**
 * The context of a request: the ids kept, in the order given, and how many were left out.
 */
export interface AskContext {
  readonly ids: readonly string[];
  readonly omitted: number;
}

/**
 * The context for `selected`: at most MAX_ASK_CONTEXT ids, each once, and the number of ids left
 * out. An id repeated in `selected` counts once, since it is one block. `omitted` counts only
 * the ids dropped for the cap.
 */
export function askContext(selected: readonly string[]): AskContext {
  const seen = new Set<string>();
  const ids: string[] = [];
  let omitted = 0;
  for (const id of selected) {
    if (seen.has(id)) continue;
    seen.add(id);
    if (ids.length < MAX_ASK_CONTEXT) ids.push(id);
    else omitted++;
  }
  return Object.freeze({ ids: Object.freeze(ids), omitted });
}

/**
 * What the request says about its context in words, for the bar's chip and a screen reader:
 * "3 blocks selected", "1 block selected", or "100 blocks selected, 9,900 left out". Empty when
 * nothing was selected.
 */
export function askContextSummary(context: AskContext): string {
  const count = context.ids.length;
  if (count === 0) return "";
  const noun = count === 1 ? "block" : "blocks";
  const left = context.omitted > 0 ? `, ${context.omitted.toLocaleString("en-GB")} left out` : "";
  return `${count.toLocaleString("en-GB")} ${noun} selected${left}`;
}
