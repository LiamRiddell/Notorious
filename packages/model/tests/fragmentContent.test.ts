/**
 * A copy of a pointed block carries a reference to its content (#1674, ADR-0438 addendum): the
 * fragment's block holds `content: { asset }`, read whole with the rest. A paste never keeps that
 * pointer, since the copy would then be a second pointer at its source: it points a copy at the
 * new document the core made for it, or at nothing; a duplicate beside its original keeps the
 * pointer as before. Hostile: a pointer with an extra field, a path, a prototype word or an id of
 * another form is refused with the fragment, and a paste is never pointed at a block's own asset.
 */
import "#sticky-kind";
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  type BoardFragment,
  copyOperations,
  type CopyPlacement,
  FRAGMENT_FORMAT,
  FRAGMENT_VAULT_FORMAT,
  FRAGMENT_VERSION,
  fragmentOf,
  plainFragmentSource,
  readFragment,
} from "../module.ts";
import type { BoardOperation } from "@notorious/protocol";

const SOURCE_ASSET = "01JB8Q6Z3V4K5M6N7P8Q9R0S1A";
const NEW_ASSET = "01JB8Q6Z3V4K5M6N7P8Q9R0S1B";

/**
 * A fragment of one pointed block `t1` and one that is not, `s1`.
 */
function pointedFragment(content: unknown = { asset: SOURCE_ASSET }): unknown {
  const block = {
    kind: "table",
    x: 0,
    y: 0,
    w: 400,
    h: 200,
    title: "Costs",
    text: "",
    parent: null,
    collapsed: false,
    style: {},
  };
  return {
    format: FRAGMENT_FORMAT,
    vault: FRAGMENT_VAULT_FORMAT,
    version: FRAGMENT_VERSION,
    origin: { board: "01JB8Q00000000000000000BRD", bounds: { x: 0, y: 0, w: 400, h: 200 } },
    blocks: [
      { id: "t1", ...block, content },
      { id: "s1", ...block, kind: "sticky", title: "" },
    ],
    connectors: [],
  };
}

/**
 * A placement that gives every copy the next id, with `pointers` when given.
 */
function placement(pointers?: ReadonlyMap<string, string>): CopyPlacement {
  let next = 0;
  return {
    dx: 0,
    dy: 0,
    frameFor: () => null,
    newId: (prefix) => `${prefix}new${next++}`,
    ...(pointers === undefined ? {} : { pointers }),
  };
}

/**
 * The pointer each add edit of a plan carries, by the new block's id.
 */
function pointersOf(operations: readonly BoardOperation[]): Record<string, unknown> {
  const found: Record<string, unknown> = {};
  for (const operation of operations) {
    if (operation.action === "add") {
      found[operation.block.id] = Reflect.get(operation.block, "content");
    }
  }
  return found;
}

/**
 * The fragment of `value`, which must read.
 */
function read(value: unknown): BoardFragment {
  const result = readFragment(value);
  assert(result.ok, result.ok ? "" : result.message);
  return result.fragment;
}

Deno.test("fragment content: a pointed block's reference is read with the fragment and kept as it is", () => {
  const fragment = read(pointedFragment());
  assertEquals(fragment.blocks.find((block) => block.id === "t1")?.content, {
    asset: SOURCE_ASSET,
  });
  assertEquals(fragment.blocks.find((block) => block.id === "s1")?.content, undefined);
});

Deno.test("fragment content: a copy made from a block that points carries its reference", () => {
  const source = plainFragmentSource([
    {
      id: "t1",
      kind: "table",
      x: 0,
      y: 0,
      w: 400,
      h: 200,
      title: "Costs",
      text: "",
      parent: null,
      collapsed: false,
      style: {},
      z: "a0",
      locked: false,
      lockedBy: null,
      content: { asset: SOURCE_ASSET },
    },
  ], []);
  const made = fragmentOf(source, ["t1"], "01JB8Q00000000000000000BRD");
  assert(made.ok);
  assertEquals(made.fragment.blocks[0]?.content, { asset: SOURCE_ASSET });
  // What it makes reads back: the copy is a fragment a paste takes.
  assert(readFragment(made.fragment).ok);
});

Deno.test("fragment content: a paste never keeps the reference, and points a copy only where it is told", () => {
  const fragment = read(pointedFragment());
  const bare = copyOperations(fragment, placement(new Map()));
  assert(bare.ok);
  assertEquals(Object.values(pointersOf(bare.operations)), [undefined, undefined]);
  const given = copyOperations(fragment, placement(new Map([["t1", NEW_ASSET]])));
  assert(given.ok);
  assertEquals(pointersOf(given.operations), { bnew0: { asset: NEW_ASSET }, bnew1: undefined });
  // A pair naming a block that is not in the fragment points nothing.
  const stray = copyOperations(fragment, placement(new Map([["nope", NEW_ASSET]])));
  assert(stray.ok);
  assertEquals(Object.values(pointersOf(stray.operations)), [undefined, undefined]);
});

Deno.test("fragment content: a duplicate beside its original keeps the pointer it had", () => {
  const fragment = read(pointedFragment());
  const kept = copyOperations(fragment, placement());
  assert(kept.ok);
  assertEquals(pointersOf(kept.operations)["bnew0"], { asset: SOURCE_ASSET });
});

Deno.test("fragment content: a reference of any other form refuses the fragment by name", () => {
  const hostile: unknown[] = [
    { asset: "../../etc/passwd" },
    { asset: "x".repeat(26) },
    { asset: SOURCE_ASSET, extra: true },
    { asset: SOURCE_ASSET.toLowerCase() },
    { asset: `${SOURCE_ASSET}0` },
    { asset: null },
    { asset: { nested: SOURCE_ASSET } },
    {},
    SOURCE_ASSET,
    [SOURCE_ASSET],
    ...PROTOTYPE_WORDS.map((word) => ({ asset: word })),
    JSON.parse(`{"asset": "${SOURCE_ASSET}", "__proto__": {"asset": "x"}}`),
  ];
  for (const content of hostile) {
    const result = readFragment(pointedFragment(content));
    assertEquals(result.ok, false, JSON.stringify(content));
  }
});
