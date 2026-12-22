/**
 * @module
 * The card layer cuts a card off where it crosses a clipping frame's edge (#134), the frame's own
 * card from its name band 24 above it. The clip is the card layer's, whatever draws the frame; Clip
 * content in the frame's toolbar is the frames plugin's (`packages/plugin-frames`).
 */
import { assertEquals } from "@std/assert";
import type { DrawnCard, SceneBlock } from "@notorious/canvas";
import { NO_STYLE } from "@notorious/model/blocks";
import { cardClip } from "../src/kitCards/kitCardParts.ts";

/**
 * A sticky at 300, 100, 200 by 100.
 */
function sticky(): SceneBlock {
  return {
    id: "s1",
    kind: "sticky",
    x: 300,
    y: 100,
    w: 200,
    h: 100,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
  };
}

Deno.test("card clip: a card is cut off where it crosses the frame's edge", () => {
  const block = sticky();
  const card: DrawnCard = { block, rect: block, results: [], selected: false };
  assertEquals(cardClip(card), undefined);
  assertEquals(
    cardClip({ ...card, clip: { x: 300, y: 100, w: 100, h: 100 } }),
    "inset(0px 100px 0px 0px)",
  );
  // A frame's card starts at its name band, 24 above it, so its clip starts 24 lower.
  const inner: DrawnCard = { ...card, block: { ...block, kind: "frame" } };
  assertEquals(
    cardClip({ ...inner, clip: { x: 300, y: 100, w: 100, h: 100 } }, -24),
    "inset(24px 100px 0px 0px)",
  );
});
