/**
 * @module
 * Tests for the context toolbar's sections kept outside React (composedToolbar.ts) and the
 * comparison under it (`sameData`, `sameSections` in blocks/selectionToolbar.ts): a change that
 * leaves the bar as it was (a block moved, text typed, an edit opened on a kind with no text
 * sections) answers the same array, so React draws nothing; a change to what the bar shows or
 * does answers a new one. Hostile inputs (prototype names, inputs that refer to themselves or
 * nest without end, a Map, a function, NaN, 10,000 blocks) are compared without a throw, and any
 * doubt counts as a change.
 */
import {
  assert,
  assertEquals,
  assertFalse,
  assertNotStrictEquals,
  assertStrictEquals,
} from "@std/assert";
import { NO_STYLE } from "@notorious/model/blocks";
import {
  assertFasterThan,
  expectPrototypeUntouched,
  PROTOTYPE_WORDS,
  VALUE_EDGES,
} from "#test-kit";
import type { SceneBlock } from "@notorious/canvas";
import type { ToolbarOffer } from "../src/blocks/kindInstances.ts";
import {
  type ComposedSection,
  composeToolbar,
  MAX_COMPARE_DEPTH,
  sameData,
  sameSections,
} from "../src/blocks/selectionToolbar.ts";
import type { ToolbarSection } from "../src/blocks/shared/contract.ts";
import { COLLAPSE_SECTION } from "../src/blocks/shared/sections.ts";
import { ComposedToolbar, type EditWatch, type ToolbarSource } from "../src/composedToolbar.ts";

/**
 * A note with its defaults filled in.
 */
function note(id: string, fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id,
    kind: "note",
    x: 0,
    y: 0,
    w: 100,
    h: 100,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...fields,
  };
}

/**
 * A text section shown only while a block is edited.
 */
const TEXT_SECTION: ToolbarSection = Object.freeze({
  ...COLLAPSE_SECTION,
  id: "text-style",
  order: 30,
  mode: "text",
});

/**
 * Kind instances standing in for the real ones: blocks and sections set by hand, a version moved
 * by `bump`, and the listeners called when it moves.
 */
class FakeSource implements ToolbarSource {
  blocks: SceneBlock[] = [note("a")];
  sections: readonly ToolbarSection[] = [COLLAPSE_SECTION];
  covering = true;
  version = 0;
  composed = 0;
  readonly listeners = new Set<() => void>();
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  snapshot = () => this.version;
  toolbarOffers(): readonly ToolbarOffer[] {
    this.composed++;
    return [{ kind: "note", sections: this.sections, blocks: this.blocks }];
  }
  covers(): boolean {
    return this.covering;
  }
  bump(): void {
    this.version++;
    for (const listener of this.listeners) listener();
  }
}

/**
 * An edit lifecycle whose phase is set by hand.
 */
class FakeEdits implements EditWatch {
  phase = "idle";
  readonly listeners = new Set<() => void>();
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}

/**
 * A toolbar over a fake source and edit, and both.
 */
function composed(): { source: FakeSource; edits: FakeEdits; toolbar: ComposedToolbar } {
  const source = new FakeSource();
  const edits = new FakeEdits();
  return { source, edits, toolbar: new ComposedToolbar(source, edits, () => undefined) };
}

Deno.test("composed toolbar: a move or typed text answers the same sections", () => {
  const { source, toolbar } = composed();
  const first = toolbar.sections();
  assertEquals(first.map((section) => section.id), ["collapse", "react", "comment"]);
  for (const fields of [{ x: 40 }, { text: "typed" }, { title: "named" }, { w: 400, h: 9 }]) {
    source.blocks = [note("a", fields)];
    source.bump();
    assertStrictEquals(toolbar.sections(), first, JSON.stringify(fields));
  }
});

Deno.test("composed toolbar: a change to what the bar shows or does answers new sections", () => {
  const { source, toolbar } = composed();
  const open = toolbar.sections();
  source.blocks = [note("a", { collapsed: true })];
  source.bump();
  const folded = toolbar.sections();
  assertNotStrictEquals(folded, open);
  assertEquals(folded[0]?.controls[0]?.state, true);
  // A second block selected changes what a press does, though the state stays on.
  source.blocks = [note("a", { collapsed: true }), note("b", { collapsed: true })];
  source.bump();
  assertNotStrictEquals(toolbar.sections(), folded);
  // A kind with no view in the selection takes the sections away; back, they return.
  source.covering = false;
  source.bump();
  assertEquals(toolbar.sections(), []);
  source.covering = true;
  source.bump();
  assertEquals(toolbar.sections().length, 3);
});

Deno.test("composed toolbar: composes once per version or edit phase, not per read", () => {
  const { source, edits, toolbar } = composed();
  for (let read = 0; read < 5; read++) toolbar.sections();
  assertEquals(source.composed, 1);
  edits.phase = "editing";
  toolbar.sections();
  toolbar.sections();
  assertEquals(source.composed, 2);
  source.bump();
  toolbar.sections();
  assertEquals(source.composed, 3);
});

Deno.test("composed toolbar: an edit's text sections join the one bar, and one without leaves it", () => {
  const { source, edits, toolbar } = composed();
  const resting = toolbar.sections();
  edits.phase = "editing";
  assertStrictEquals(toolbar.sections(), resting, "no text section offered: the same bar");
  source.sections = [COLLAPSE_SECTION, TEXT_SECTION];
  source.bump();
  // The text sections join the one bar (#1794): Collapse, which no text section stands in for,
  // stays; the reaction button stays (#232).
  assertEquals(toolbar.sections().map((section) => section.id), [
    "text-style",
    "collapse",
    "react",
    "comment",
  ]);
  edits.phase = "idle";
  assertEquals(toolbar.sections().map((section) => section.id), ["collapse", "react", "comment"]);
});

Deno.test("composed toolbar: subscribing hears the instances and the edit, and stops both", () => {
  const { source, edits, toolbar } = composed();
  let heard = 0;
  const stop = toolbar.subscribe(() => heard++);
  source.bump();
  for (const listener of edits.listeners) listener();
  assertEquals(heard, 2);
  stop();
  assertEquals(source.listeners.size, 0);
  assertEquals(edits.listeners.size, 0);
  // A board with no edit lifecycle yet subscribes to the instances alone.
  const alone = new ComposedToolbar(source, null, () => undefined);
  const stopAlone = alone.subscribe(() => heard++);
  assertEquals(alone.sections().length, 3);
  stopAlone();
  assertEquals(source.listeners.size, 0);
});

Deno.test("composed toolbar: 10,000 blocks moved compare as the same bar", () => {
  const { source, toolbar } = composed();
  source.blocks = Array.from({ length: 10_000 }, (_, index) => note(`n${index}`));
  source.bump();
  const first = toolbar.sections();
  source.blocks = source.blocks.map((block) => ({ ...block, x: block.x + 20 }));
  source.bump();
  const started = performance.now();
  assertStrictEquals(toolbar.sections(), first);
  assertFasterThan(
    performance.now() - started,
    50,
    "composing and comparing 10,000 blocks stays quick",
  );
  // One block of the 10,000 folded changes the state to mixed: a new bar.
  source.blocks = source.blocks.map((block, index) =>
    index === 9_999 ? { ...block, collapsed: true } : block
  );
  source.bump();
  assertEquals(toolbar.sections()[0]?.controls[0]?.state, "mixed");
});

Deno.test("same data: values, arrays and plain objects", () => {
  assert(sameData(1, 1));
  assert(sameData(Number.NaN, Number.NaN));
  assertFalse(sameData(0, -0), "a negative zero counts as a change");
  assert(sameData("", ""));
  assertFalse(sameData("a", "b"));
  assert(sameData([{ id: "a", collapsed: true }], [{ id: "a", collapsed: true }]));
  assertFalse(sameData([{ id: "a", collapsed: true }], [{ id: "a", collapsed: false }]));
  assertFalse(sameData([1, 2], [1, 2, 3]));
  assertFalse(sameData([1], { 0: 1, length: 1 }));
  assertFalse(sameData({ a: 1 }, { a: 1, b: undefined }));
  assertFalse(sameData({ a: undefined }, { b: undefined }));
  assert(sameData(Object.create(null), {}));
});

Deno.test("same data: anything not plain data is the same only as itself", () => {
  for (const value of VALUE_EDGES) {
    assert(sameData(value, value), typeof value);
  }
  assertFalse(sameData(new Map([["a", 1]]), new Map([["a", 2]])));
  assertFalse(sameData(new Map(), new Map()));
  assertFalse(sameData(new Date(0), new Date(0)));
  assertFalse(sameData(() => 1, () => 1));
  assertFalse(sameData(10n, 11n));
});

Deno.test("same data: prototype names are own keys, and nothing is polluted", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const one = JSON.parse(`{"${word}": {"polluted": true}}`);
      const same = JSON.parse(`{"${word}": {"polluted": true}}`);
      const other = JSON.parse(`{"${word}": {"polluted": false}}`);
      assert(sameData(one, same), word);
      assertFalse(sameData(one, other), word);
      assertFalse(sameData(one, {}), word);
    }
  });
});

Deno.test("same data: inputs that refer to themselves or nest without end end in a change", () => {
  const loop: Record<string, unknown> = { id: "a" };
  loop["self"] = loop;
  const twin: Record<string, unknown> = { id: "a" };
  twin["self"] = twin;
  assertFalse(sameData(loop, twin));
  assert(sameData(loop, loop));
  let deep: unknown = "end";
  let other: unknown = "end";
  for (let level = 0; level <= MAX_COMPARE_DEPTH; level++) {
    deep = [deep];
    other = [other];
  }
  assertFalse(sameData(deep, other), "past the depth limit");
  let shallow: unknown = "end";
  let shallowTwin: unknown = "end";
  for (let level = 0; level < MAX_COMPARE_DEPTH - 1; level++) {
    shallow = [shallow];
    shallowTwin = [shallowTwin];
  }
  assert(sameData(shallow, shallowTwin), "inside the depth limit");
});

Deno.test("same sections: section and control fields each count", () => {
  const offers = (blocks: SceneBlock[]): readonly ToolbarOffer[] => [
    { kind: "note", sections: [COLLAPSE_SECTION], blocks },
  ];
  const options = { editing: false, covers: true, lockedBy: () => undefined };
  const base = composeToolbar(offers([note("a")]), options);
  // A block moved composes the same bar; no sections against some does not.
  assert(sameSections(base, composeToolbar(offers([note("a", { x: 9 })]), options)));
  assert(sameSections([], []));
  assertFalse(sameSections(base, []));
  const section = base[0];
  if (section === undefined) throw new Error("no section");
  const control = section.controls[0];
  if (control === undefined) throw new Error("no control");
  const changed = (fields: Partial<ComposedSection>) => [{ ...section, ...fields }];
  // Each field of a section, then of its control, changed alone counts as a change.
  assertFalse(sameSections(base, changed({ id: "other" })));
  assertFalse(sameSections(base, changed({ order: 61 })));
  assertFalse(sameSections(base, changed({ priority: 1 })));
  assertFalse(sameSections(base, changed({ controls: [] })));
  assertFalse(sameSections(base, changed({ controls: [{ ...control, state: "mixed" }] })));
  assertFalse(
    sameSections(base, changed({ controls: [{ ...control, enabled: { reason: "x" } }] })),
  );
  assertFalse(
    sameSections(
      [{ ...section, controls: [{ ...control, enabled: { reason: "Held by A" } }] }],
      [{ ...section, controls: [{ ...control, enabled: { reason: "Held by B" } }] }],
    ),
  );
  assertFalse(
    sameSections(base, changed({ controls: [{ ...control, control: { ...control.control } }] })),
  );
  // Someone else holding the block dims the control with their name.
  const locked = composeToolbar(offers([note("a")]), { ...options, lockedBy: () => "Sam" });
  assertFalse(sameSections(base, locked), "a lock dims the control");
});

Deno.test("composed toolbar: a held cell shows its sections, and the same cell the same bar (#1410)", () => {
  const source = new FakeSource();
  const cellSection: ToolbarSection = Object.freeze({
    ...COLLAPSE_SECTION,
    id: "cell",
    order: 1,
    shows: (selection: { readonly cell?: unknown }) => selection.cell !== undefined,
  });
  source.sections = [COLLAPSE_SECTION, cellSection];
  const listeners = new Set<() => void>();
  let held: { table: string; cell: { row: string; column: string } } | null = null;
  const cells = {
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    current: () => held,
  };
  const toolbar = new ComposedToolbar(source, null, () => undefined, () => null, null, cells);
  let heard = 0;
  const stop = toolbar.subscribe(() => heard++);
  const none = toolbar.sections();
  assertFalse(none.some((section) => section.id === "cell"), "no cell held");
  held = { table: "a", cell: { row: "r1", column: "c1" } };
  for (const listener of listeners) listener();
  assertEquals(heard, 1);
  const shown = toolbar.sections();
  assert(shown.some((section) => section.id === "cell"), "the cell's section");
  assertStrictEquals(toolbar.sections(), shown, "the same cell, the same bar");
  // A cell of a block not selected shows nothing of it; let go, the section goes.
  held = { table: "elsewhere", cell: { row: "r1", column: "c1" } };
  assertFalse(toolbar.sections().some((section) => section.id === "cell"));
  held = null;
  assertFalse(toolbar.sections().some((section) => section.id === "cell"));
  stop();
  assertEquals(listeners.size, 0, "the watch is let go with the rest");
});
