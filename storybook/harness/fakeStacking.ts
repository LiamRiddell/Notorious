/**
 * @module
 * The stacking keys the fake board gives, as the core gives them (#187, ADR-0070): a block added
 * goes above the top of its band, and a story's fixture is stacked in the order it lists its
 * blocks, as the board before stored keys drew them; an arrange runs the board's own rules.
 *
 * ```mermaid
 * flowchart LR
 *   ADD["A block added"] --> TOP["keyOnTop: above its band's top"]
 *   FIXTURE["A fixture's blocks, in order"] --> ORDER["stackedInOrder: each above the last"]
 * ```
 */
import type { SceneBlock, SceneConnector } from "@notorious/canvas";
import {
  ARRANGE_TARGETS,
  bandOf,
  CARD_BAND,
  FIRST_STACK_KEY,
  keyAfter,
  MAX_ARRANGED,
  plainArrangeSource,
  type PlainStackItem,
  planArrange,
} from "@notorious/model/blocks";
import { check, list, object, oneOf, text } from "@notorious/validation";

/**
 * The key a block of `kind` added now takes: above the top of its band, which holds the
 * connectors too when it is the cards' band. A connector takes the cards' band's (ADR-0125).
 */
export function keyOnTop(
  blocks: ReadonlyMap<string, SceneBlock>,
  kind: string,
  connectors: Iterable<SceneConnector> = [],
): string {
  const band = bandOf(kind);
  let top = "";
  for (const block of blocks.values()) {
    if (bandOf(block.kind) === band && block.z > top) top = block.z;
  }
  if (band === CARD_BAND) {
    for (const connector of connectors) {
      if ((connector.z ?? "") > top) top = connector.z ?? "";
    }
  }
  return keyAfter(top) ?? FIRST_STACK_KEY;
}

/**
 * `connectors` with a key each, above every block of `blocks` in the order given, as the board's
 * migration keyed them over the cards they drew over; a connector with a key keeps it.
 */
export function linesInOrder(
  blocks: readonly SceneBlock[],
  connectors: readonly SceneConnector[],
): SceneConnector[] {
  let top: string | null = null;
  for (const block of blocks) {
    if (bandOf(block.kind) === CARD_BAND && block.z > (top ?? "")) {
      top = block.z;
    }
  }
  return connectors.map((connector) => {
    if ((connector.z ?? "") !== "") return connector;
    top = keyAfter(top) ?? FIRST_STACK_KEY;
    return { ...connector, z: top };
  });
}

/**
 * `blocks` with a key each, in the order given within each band; a block with a key keeps it.
 */
export function stackedInOrder(blocks: readonly SceneBlock[]): SceneBlock[] {
  const tops = new Map<number, string>();
  return blocks.map((block) => {
    if (block.z !== "") return block;
    const band = bandOf(block.kind);
    const z = keyAfter(tops.get(band) ?? null) ?? FIRST_STACK_KEY;
    tops.set(band, z);
    return { ...block, z };
  });
}

/**
 * The blocks and the changed blocks an arrange works on, as a fake board's draft holds them.
 */
export interface StackDraft {
  readonly blocks: Map<string, SceneBlock>;
  readonly changedBlocks: Set<string>;
}

/**
 * Runs `board.block.arrange` on the draft, as the core plans and applies it: the same rules over
 * the draft's blocks, each key they write set on its block. Answers why it is refused, or
 * undefined; an arrange with nothing to move changes no block.
 */
export function arrangeInDraft(
  draft: StackDraft,
  input: Readonly<Record<string, unknown>>,
): string | undefined {
  const read = check(ARRANGE_CALL, input);
  if (!read.ok) return "not an arrange";
  const items = [...draft.blocks.values()].map((block): PlainStackItem => ({
    item: "block",
    id: block.id,
    band: bandOf(block.kind),
    z: block.z,
    rect: { x: block.x, y: block.y, w: block.w, h: block.h },
  }));
  const planned = planArrange(
    plainArrangeSource(items),
    read.value.blocks,
    [],
    read.value.to,
  );
  if (!planned.ok) return planned.code;
  for (const change of planned.changes) {
    const block = draft.blocks.get(change.id);
    if (block === undefined) continue;
    draft.blocks.set(change.id, { ...block, z: change.z });
    draft.changedBlocks.add(change.id);
  }
  return undefined;
}

/**
 * The input of `board.block.arrange` as the fake board takes it: blocks, never connectors.
 */
const ARRANGE_CALL = object({
  blocks: list(text({ max: 64 }), { max: MAX_ARRANGED, unique: true }),
  to: oneOf(ARRANGE_TARGETS),
});
