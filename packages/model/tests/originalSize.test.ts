/**
 * @module
 * Each kind's original size (#78): a note a new one's size, a sticky its S size,
 * a shape its default, an image its picture's size, and none for a frame, a board link or a text block; the
 * answer never depends on the block it is asked of, hostile fields included.
 */
import "#sticky-kind";
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { BLOCK_KINDS, blockDefinition } from "../blocks.ts";
import { Board } from "../module.ts";

Deno.test("original size: each kind's, or none for a frame, a text block, a drawing and a diagram", () => {
  const expected: Record<string, { w: number; h: number } | null> = {
    note: { w: 320, h: 180 },
    sticky: { w: 200, h: 200 },
    frame: null,
    // A board link crops its preview to any shape, so it has none (board-link.md section 18).
    boardLink: null,
    shape: { w: 200, h: 200 },
    textBlock: null,
    stroke: null,
    image: { w: 640, h: 480 },
    linkCard: { w: 322, h: 258 },
    stamp: { w: 48, h: 48 },
    // A table with no columns starts again at its own size; one with columns fits them.
    table: { w: 480, h: 220 },
    // A diagram's size is its drawing's, which only the page knows, so it has none of its own.
    mermaid: null,
  };
  const board = Board.create();
  for (const kind of BLOCK_KINDS) {
    const definition = blockDefinition(kind);
    if (definition === undefined) continue;
    const id = `b${kind}`;
    const input = { id, kind, x: 0, y: 0, w: 7, h: 9 };
    board.addBlock(
      kind === "boardLink"
        ? { ...input, target: "01JB8Q00000000000000000BRD" }
        : definition.fields.points === true
        ? { ...input, points: [1, 2, 0.5] }
        : definition.fields.image === true
        ? { ...input, image: { asset: `${"a".repeat(64)}.png`, width: 640, height: 480 } }
        : definition.fields.linkCard === true
        ? { ...input, href: "https://example.com" }
        : input,
    );
    const block = board.block(id);
    if (block === undefined) continue;
    assertEquals(definition.originalSize(block), expected[kind] ?? null, kind);
    // A kind with one starts at it; an image's is its picture's.
    const size = definition.originalSize(block);
    if (size !== null && definition.fields.image !== true) {
      assertEquals(size, definition.defaultSize, kind);
    }
  }
});

Deno.test("hostile: a block with prototype words or odd sizes gets the same original size", () => {
  const definition = blockDefinition("sticky");
  const board = Board.create();
  for (const [index, word] of PROTOTYPE_WORDS.entries()) {
    board.addBlock({ id: `s${index}`, kind: "sticky", x: 0, y: 0, w: 1, h: 1e6, title: word });
    const block = board.block(`s${index}`);
    if (block === undefined) continue;
    assertEquals(definition?.originalSize(block), { w: 200, h: 200 }, word);
  }
});
