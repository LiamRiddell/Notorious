/**
 * The extra parts of a block a discard puts back (ADR-0671): finding which differ between two
 * states, copying one part from an earlier state without touching the rest, and the commands that
 * turn a part back, none when it already matches. A tag or layer the board no longer has is
 * reported as left out and gets no command. Hostile: tag and layer names taken from inherited
 * property names reach a command only as data.
 */
import { assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import type { HistoryBlock } from "@notorious/model";
import type { Layer } from "@notorious/protocol";
import {
  EXTRA_PARTS,
  type ExtraPart,
  extraPartCalls,
  extraPartsChanged,
  type PartNames,
  withExtraPart,
} from "../src/discardParts.ts";

/**
 * A sticky's history fields with `changes` over them.
 */
function block(changes: Partial<HistoryBlock> = {}): HistoryBlock {
  return {
    id: "a",
    kind: "sticky",
    x: 0,
    y: 0,
    w: 200,
    h: 200,
    title: "",
    parent: null,
    collapsed: false,
    style: {},
    z: "V1",
    locked: false,
    lockedBy: null,
    ...changes,
  };
}

/**
 * Names for the board: tags t1 and t2, a layer l1 and a locked layer l2; what is asked for and
 * missing is recorded in `left`.
 */
function names(left: string[] = []): PartNames {
  const tags = new Map([["t1", "Risk"], ["t2", "Idea"]]);
  const layers = new Map<string, Layer>([
    ["l1", { id: "l1", name: "Notes", z: "V1", hidden: false, locked: false }],
    ["l2", { id: "l2", name: "Locked", z: "V2", hidden: false, locked: true }],
  ]);
  return {
    tagName: (id) => tags.get(id) ?? null,
    layer: (
      id,
    ) => (id === undefined
      ? { id: "", name: "Default", z: "", hidden: false, locked: false }
      : layers.get(id) ?? null),
    leftOutTag: (id) => void left.push(`tag ${id}`),
    leftOutLayer: (id) => void left.push(`layer ${id}`),
  };
}

Deno.test("extra parts: each part that differs is found, and equal values find nothing", () => {
  assertEquals(extraPartsChanged(block(), block()), []);
  assertEquals(extraPartsChanged(block({ tags: ["t1", "t2"] }), block({ tags: ["t2", "t1"] })), []);
  assertEquals(extraPartsChanged(block(), block({ tags: ["t1"] })), ["tags"]);
  assertEquals(extraPartsChanged(block(), block({ layer: "l1" })), ["layer"]);
  assertEquals(extraPartsChanged(block(), block({ z: "V2" })), ["order"]);
  assertEquals(extraPartsChanged(block(), block({ flipY: true })), ["flip"]);
  assertEquals(extraPartsChanged(block(), block({ folded: true })), ["folded"]);
  assertEquals(extraPartsChanged(block(), block({ clip: true })), ["frameOptions"]);
  assertEquals(extraPartsChanged(block(), block({ frameOrder: "V3" })), ["frameOrder"]);
  assertEquals(extraPartsChanged(block(), block({ target: "b2" })), ["target"]);
});

Deno.test("extra parts: copying one part takes the rest as it was and drops a field the earlier lacked", () => {
  const earlier = block({ x: 5, tags: ["t1"], z: "V1" });
  const now = block({ x: 50, tags: ["t2"], z: "V9", layer: "l1" });
  assertEquals(withExtraPart(now, earlier, "tags"), { ...now, tags: ["t1"] });
  assertEquals(withExtraPart(now, earlier, "order"), { ...now, z: "V1" });
  const dropped = withExtraPart(now, earlier, "layer");
  assertEquals("layer" in dropped, false);
  assertEquals(dropped.x, 50);
  for (const part of EXTRA_PARTS) assertEquals(withExtraPart(now, now, part), now);
});

Deno.test("extra parts: tags go on and off by name, and a tag the board lost is left out", () => {
  const left: string[] = [];
  assertEquals(
    extraPartCalls("a", "tags", block({ tags: ["t1"] }), block({ tags: ["t2"] }), names(left), 3),
    [
      { command: "board.block.tag", input: { ids: ["a"], name: "Risk" } },
      { command: "board.block.untag", input: { ids: ["a"], name: "Idea" } },
    ],
  );
  assertEquals(extraPartCalls("a", "tags", block({ tags: ["gone"] }), block(), names(left), 3), []);
  assertEquals(left, ["tag gone"]);
});

Deno.test("extra parts: a layer goes back by name, none for a locked or missing one", () => {
  const left: string[] = [];
  assertEquals(extraPartCalls("a", "layer", block({ layer: "l1" }), block(), names(left), 1), [
    { command: "board.block.move_to_layer", input: { ids: ["a"], layer: "Notes" } },
  ]);
  assertEquals(extraPartCalls("a", "layer", block({ layer: "l2" }), block(), names(left), 1), []);
  assertEquals(extraPartCalls("a", "layer", block({ layer: "l9" }), block(), names(left), 1), []);
  assertEquals(left, ["layer l2", "layer l9"]);
  assertEquals(
    extraPartCalls("a", "layer", block({ layer: "l1" }), block({ layer: "l1" }), names(), 1),
    [],
  );
});

Deno.test("extra parts: order, flip, fold, frame, target and picture each plan one command", () => {
  // Equal states plan nothing for any part.
  const none = (part: ExtraPart) => extraPartCalls("a", part, block(), block(), names(), 1);
  for (const part of EXTRA_PARTS) assertEquals(none(part), []);
  // Each part that differs plans its one command (a flip across both axes plans two).
  assertEquals(extraPartCalls("a", "order", block({ z: "" }), block({ z: "V4" }), names(), 1), [
    { command: "board.block.restack", input: { blocks: [{ id: "a", z: null }] } },
  ]);
  assertEquals(
    extraPartCalls("a", "flip", block({ flipX: true }), block({ flipY: true }), names(), 1).length,
    2,
  );
  assertEquals(extraPartCalls("a", "folded", block({ folded: true }), block(), names(), 1), [
    { command: "board.block.fold", input: { ids: ["a"], folded: true } },
  ]);
  assertEquals(
    extraPartCalls(
      "a",
      "frameOptions",
      block({ contentHidden: true }),
      block({ contentHidden: false }),
      names(),
      1,
    ),
    [
      { command: "board.frame.hide", input: { ids: ["a"] } },
    ],
  );
  assertEquals(
    extraPartCalls("a", "frameOrder", block(), block({ frameOrder: "V2" }), names(), 1),
    [
      { command: "board.block.restack", input: { blocks: [{ id: "a", frameOrder: null }] } },
    ],
  );
  assertEquals(
    extraPartCalls("a", "target", block({ target: "b1" }), block({ target: "b2" }), names(), 1),
    [
      { command: "board.link.retarget", input: { block: "a", target: "b1" } },
    ],
  );
});

Deno.test("extra parts: names like inherited properties reach a command only as data", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const hostile: PartNames = {
        ...names(),
        tagName: () => word,
        layer: () => ({ id: "l", name: word, z: "V1", hidden: false, locked: false }),
      };
      const [tag] = extraPartCalls("a", "tags", block({ tags: ["t"] }), block(), hostile, 1);
      assertEquals(tag?.input, { ids: ["a"], name: word });
      const [move] = extraPartCalls("a", "layer", block({ layer: "l" }), block(), hostile, 1);
      assertEquals(move?.input, { ids: ["a"], layer: word });
    }
  });
});
