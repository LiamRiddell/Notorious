/**
 * @module
 * Board patches merged (../src/patchMerge.ts, #1444), the rules the core's queue and the page's
 * frames share: each block, connector and comment thread at its latest state, the ones taken
 * away and not brought back, merged one patch at a time or all at once alike, and ids named like
 * prototype fields kept as ids.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { CommentsMerger, mergeComments, mergeParts, PartsMerger } from "../module.ts";

/**
 * A patch with blocks and connectors by id and the ids taken away.
 */
function patch(
  blocks: { id: string; x?: number }[],
  removed: string[] = [],
  connectors: { id: string }[] = [],
  disconnected: string[] = [],
) {
  return { blocks, removed, connectors, disconnected };
}

Deno.test("merged parts: the latest of each block and connector, and what stays away", () => {
  const parts = mergeParts([
    patch([{ id: "a", x: 1 }, { id: "b", x: 1 }], [], [{ id: "c1" }]),
    { ...patch([], ["b"], [], ["c1"]), removedBy: [{ block: "b" }] },
    patch([{ id: "a", x: 3 }]),
  ]);
  assertEquals(parts?.blocks, [{ id: "a", x: 3 }]);
  assertEquals([parts?.removed, parts?.removedBy], [["b"], [{ block: "b" }]]);
  assertEquals([parts?.connectors, parts?.disconnected], [[], ["c1"]]);
  assertEquals(mergeParts([]), null);
  // Brought back, a block and a connector are no longer away.
  const back = mergeParts([patch([], ["a"], [], ["c"]), patch([{ id: "a" }], [], [{ id: "c" }])]);
  assertEquals([back?.removed, back?.disconnected], [[], []]);
});

Deno.test("merged parts: added one at a time, the same as all at once", () => {
  const patches = Array.from(
    { length: 50 },
    (_, index) =>
      patch([{ id: `n${index % 7}`, x: index }], index % 5 === 0 ? [`n${(index + 3) % 7}`] : []),
  );
  const merger = new PartsMerger<ReturnType<typeof patch>>();
  for (const one of patches) merger.add(one);
  assertEquals(merger.parts(), mergeParts(patches));
  assertEquals(new PartsMerger().parts(), null);
  assert(merger.holds("n0") || merger.holds("n1"));
});

Deno.test("merged comments: the latest of each thread, the ones deleted, the last read points", () => {
  const merged = mergeComments<{ id: string; text: string }, string>([
    { comments: [{ id: "t1", text: "one" }, { id: "t2", text: "two" }] },
    {},
    { comments: [{ id: "t1", text: "edited" }], commentsRemoved: ["t2"], commentReads: "r1" },
    { commentReads: "r2" },
  ]);
  assertEquals(merged, {
    comments: [{ id: "t1", text: "edited" }],
    commentsRemoved: ["t2"],
    commentReads: "r2",
  });
  // A thread deleted and then sent again is a thread, not a deletion.
  const again = new CommentsMerger<{ id: string }, never>();
  again.add({ commentsRemoved: ["t3"] });
  again.add({ comments: [{ id: "t3" }] });
  assertEquals(again.merged(), { comments: [{ id: "t3" }] });
  assertEquals(mergeComments([{}, {}]), {});
});

Deno.test("merged parts and comments: hostile: ids named like prototype fields are only ids", async () => {
  await expectPrototypeUntouched(() => {
    const parts = mergeParts(
      PROTOTYPE_WORDS.map((word) => patch([{ id: word }], [], [{ id: word }])),
    );
    assertEquals(parts?.blocks.map((block) => block.id), [...PROTOTYPE_WORDS]);
    const gone = mergeParts([patch([], [...PROTOTYPE_WORDS])]);
    assertEquals(gone?.removed, [...PROTOTYPE_WORDS]);
    const comments = mergeComments(PROTOTYPE_WORDS.map((word) => ({ comments: [{ id: word }] })));
    assertEquals(comments.comments?.map((thread) => thread.id), [...PROTOTYPE_WORDS]);
  });
});
