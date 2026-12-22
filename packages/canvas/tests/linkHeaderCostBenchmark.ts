/**
 * @module
 * What the link card's header costs per block each time the header layer works out a label (0.31.0
 * S4): its text, its mark and its buttons for 1,000 cards, against the board link's text for the
 * same count. Run alone with `deno run -A packages/canvas/tests/linkHeaderCostBenchmark.ts`; it prints
 * microseconds per block and per 1,000 blocks, and takes about a second.
 */
import { LINK_CARD_SIZE, NO_STYLE } from "@notorious/model/blocks";
import { linkCardButtons, linkCardCaption } from "../src/blocks/linkCard.ts";
import { linkCaption } from "../src/blocks/boardLink.ts";
import type { SceneBlock } from "../src/blockSprite/spriteTypes.ts";
import { linkCardSite } from "@notorious/model/blocks";

/**
 * A link card at `index` for a web page.
 */
function card(index: number): SceneBlock {
  return {
    id: `c${index}`,
    kind: "linkCard",
    x: 0,
    y: 0,
    ...LINK_CARD_SIZE,
    title: `Page ${index}`,
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    href: `https://example.com/page/${index}`,
  };
}

/**
 * Microseconds `work` takes per call over `rounds` rounds of 1,000 blocks, the best round.
 */
function perBlock(work: (block: SceneBlock) => unknown, blocks: readonly SceneBlock[]): number {
  let best = Number.POSITIVE_INFINITY;
  for (let round = 0; round < 20; round++) {
    const started = performance.now();
    for (const block of blocks) work(block);
    best = Math.min(best, performance.now() - started);
  }
  return (best * 1_000) / blocks.length;
}

const blocks = Array.from({ length: 1_000 }, (_, index) => card(index));
const untitled = blocks.map((block) => ({ ...block, title: "" }));
const linked = blocks.map((block) => ({
  ...block,
  kind: "boardLink",
  link: { state: "ok" as const, name: "Budget", project: null, preview: null },
}));
const readings: Record<string, number> = {
  "card text, titled (us per block)": perBlock(linkCardCaption, blocks),
  "card text, untitled (parses the address)": perBlock(linkCardCaption, untitled),
  "card mark (us per block)": perBlock((block) => linkCardSite(block.href), blocks),
  "card buttons (us per block)": perBlock(linkCardButtons, blocks),
  "board link text (us per block)": perBlock(linkCaption, linked),
};
for (const [name, value] of Object.entries(readings)) {
  const line = `${name}: ${value.toFixed(2)} us per block, ${value.toFixed(2)} ms per 1,000
`;
  Deno.stdout.writeSync(new TextEncoder().encode(line));
}
