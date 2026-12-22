/**
 * @module
 * What the layer reads of the chat's context (agent chat step 5): the window's context, settled
 * (`chatContextSource.ts`), the person's choices from the store, and the chips and send context made
 * from both, kept until one of them changes. Also the words said when a chip is pinned, unpinned or
 * removed, once per change, in the chat's polite region.
 */
import { useEffect, useMemo, useRef } from "react";
import type { ChatSnapshot } from "./chatStore.ts";
import {
  type ContextChipData,
  type ContextInput,
  deriveContext,
  type DerivedContext,
} from "./chatContext.ts";
import type { ChangeSaid } from "./chatContextState.ts";
import { KNOWN_KINDS, useContextInput } from "./chatContextSource.ts";
import { chipLabel } from "./chatContextWords.ts";
import type { AiAgentTranslate } from "./aiAgentWords.ts";

/**
 * The chat's context now: the input, what is derived from it and a function that reads it afresh.
 */
export function useChatContext(
  snapshot: ChatSnapshot,
): {
  readonly input: ContextInput;
  readonly derived: DerivedContext;
  readonly refresh: () => void;
} {
  const { input, refresh } = useContextInput();
  const derived = useMemo(
    () => deriveContext(input, snapshot.context, KNOWN_KINDS),
    [input, snapshot.context],
  );
  return { input, derived, refresh };
}

/**
 * The words for one change to the context, naming the chip by its label as it was drawn before the
 * change, so a screen reader hears "Removed 3 stickies" and never a chip's id. A chip that was never
 * drawn (it was folded away, or came and went inside one beat) falls back to the plain word for its
 * kind rather than its id. Null for a change that says nothing (following on or off, an add).
 */
export function saidWords(
  said: ChangeSaid,
  before: readonly ContextChipData[],
  translate: AiAgentTranslate,
): string | null {
  const chip = before.find((each) => each.id === said.chip);
  const name = chip === undefined ? translate("agentChat.chips") : chipLabel(chip.label, translate);
  if (said.kind === "removed") return translate("agentChat.chip.removedSaid", { chip: name });
  if (said.kind === "pinned") return translate("agentChat.chip.pinnedSaid", { chip: name });
  if (said.kind === "unpinned") return translate("agentChat.chip.unpinnedSaid", { chip: name });
  return null;
}

/**
 * Says each change to the context once, in the chat's polite region. The label is read from the
 * chips drawn before the change, which a ref holds until the next draw replaces them.
 */
export function useContextSaid(
  snapshot: ChatSnapshot,
  derived: DerivedContext,
  translate: AiAgentTranslate,
  say: (words: string) => void,
): void {
  const said = snapshot.contextSaid;
  const before = useRef<readonly ContextChipData[]>(derived.chips);
  const drawn = useRef<readonly ContextChipData[]>(derived.chips);
  // The chips of the draw before this one, kept while this draw's effects run.
  before.current = drawn.current;
  useEffect(() => {
    if (said === null) return;
    const words = saidWords(said.said, before.current, translate);
    if (words !== null) say(words);
  }, [said?.id]);
  useEffect(() => {
    drawn.current = derived.chips;
  });
}
