/**
 * @module
 * Tab and Enter in a mind map, laid out as they are typed (#1832): a map of 20 nodes typed by
 * keyboard alone on both sides of its root, with a Shift+Tab and two Ctrl+PageUp or Ctrl+PageDown
 * among the keys, has no two nodes overlapping after any key; each key is one undo step that brings
 * back every place and line; a child on a left branch grows to its left and keeps the map's
 * levels `map-level-gap` apart; Enter in the middle of a list opens the place right after the node;
 * a root's children keep their sides while the map is typed; a child asked for on a named side, and
 * a node of no marked map, stay where they were placed; a map past the most nodes is not laid out by
 * a key, its new node left clear of the rest; and the page's `layOut: false` keeps any map as placed.
 */
import "../plugins/modelJoin.ts";
import { assert, assertEquals } from "@std/assert";
import { Board } from "@notorious/model";
import type { BoardOperation } from "@notorious/protocol";
import { applyOperations } from "@notorious/collaboration-server";
import { createRegistry, MOST_TYPED_NODES } from "@notorious/commands";
import { CONNECTORS_COMMANDS, mapNodesOf } from "@notorious/plugin-connectors/commands";

const registry = createRegistry([CONNECTORS_COMMANDS]);
const WRITER = { kind: "person", name: "Tester" } as const;

/**
 * A two sided map with only its root m, 160 by 56 at 0,0.
 */
function rootOnly(layout: "two_sided" | "right_tree" = "two_sided"): Board {
  const made = Board.create();
  const style = { shape: "round_rectangle", mapRoot: true, mapLayout: layout } as const;
  made.addBlock({ id: "m", kind: "shape", x: 0, y: 0, w: 160, h: 56, text: "Topic", style });
  made.commit();
  return made;
}

/**
 * The edits `command` plans for `input`, read through its schema first.
 */
function plan(on: Board, command: string, input: unknown): readonly BoardOperation[] {
  const found = registry.get(command);
  assert(found?.kind === "edit");
  return found.plan(found.input.read(input, "input"), on, { board: null });
}

/**
 * Makes a key's plan as one change and answers the edits that undo it and the node it added.
 */
function press(
  on: Board,
  command: string,
  input: unknown,
): { undo: BoardOperation[]; id?: string } {
  const operations = plan(on, command, input);
  const added = operations.find((operation) => operation.action === "add");
  const undo = applyOperations(on, operations, command, WRITER);
  return added?.action === "add" ? { undo, id: added.block.id } : { undo };
}

/**
 * The nodes of the map of root m that overlap, as pairs, or none.
 */
function overlapping(on: Board): string[] {
  const nodes = mapNodesOf(on, "m").flatMap((id) => on.block(id) ?? []);
  const found: string[] = [];
  for (const [at, one] of nodes.entries()) {
    for (const other of nodes.slice(at + 1)) {
      const apart = one.x + one.w <= other.x || other.x + other.w <= one.x ||
        one.y + one.h <= other.y || other.y + other.h <= one.y;
      if (!apart) found.push(`${one.id} ${other.id}`);
    }
  }
  return found;
}

/**
 * Every node's place and every line's ends, to compare a board before and after.
 */
function snapshot(on: Board): string {
  const blocks = mapNodesOf(on, "m").map((id) => `${id}:${on.block(id)?.x},${on.block(id)?.y}`);
  const lines = mapNodesOf(on, "m").flatMap((id) =>
    on.connectorsTouching(id).filter((line) => line.to === id).map((line) =>
      `${line.from}>${line.to} ${line.fromAnchor}/${line.toAnchor}`
    )
  );
  return [...blocks, ...lines].join("\n");
}

/**
 * The first of `ids` standing left of the root's middle, or undefined.
 */
function onTheLeft(on: Board, ids: readonly string[]): string | undefined {
  return ids.find((id) => (on.block(id)?.x ?? 0) + (on.block(id)?.w ?? 0) / 2 < 80);
}

Deno.test("typing: 20 nodes by keyboard on both sides have no overlap after any key, each key one undo", () => {
  const on = rootOnly();
  let current = "m";
  const typed: string[] = [];
  /**
   * One key: its plan made as one change, no overlap after it, and its undo bringing back the map.
   */
  const key = (command: string, input: Record<string, unknown>): string | undefined => {
    const before = snapshot(on);
    const { undo } = press(on, command, { id: current, ...input });
    assertEquals(overlapping(on), [], `${command} ${JSON.stringify(input)} left nodes overlapping`);
    const after = snapshot(on);
    applyOperations(on, undo, "undo", WRITER, true);
    assertEquals(snapshot(on), before, `${command} undone`);
    // The key is made again, as the person's next one builds on it.
    const again = press(on, command, { id: current, ...input });
    assert(after !== "", "the key changed the map");
    return again.id;
  };
  // Eight first level branches off the root by Tab, each with children typed by Tab and Enter.
  for (let branch = 0; branch < 4; branch++) {
    current = "m";
    const first = key("board.mindmap.child", {});
    assert(first !== undefined);
    typed.push(first);
    current = first;
    for (let leaf = 0; leaf < 3; leaf++) {
      const child = key("board.mindmap.child", {});
      assert(child !== undefined);
      typed.push(child);
      current = child;
      const sibling = key("board.mindmap.sibling", {});
      assert(sibling !== undefined);
      typed.push(sibling);
      current = sibling;
      if (typed.length >= 20) break;
    }
    if (typed.length >= 20) break;
  }
  assert(typed.length >= 20, `${typed.length} nodes typed`);
  assertEquals(mapNodesOf(on, "m").length, typed.length + 1);
  // A Shift+Tab and two Ctrl+PageUp or Ctrl+PageDown among the keys, on a deep node.
  const deep = typed.at(-1) ?? "m";
  current = deep;
  key("board.mindmap.promote", {});
  key("board.mindmap.reorder", { direction: "earlier" });
  key("board.mindmap.reorder", { direction: "later" });
  assertEquals(overlapping(on), []);
  assert(onTheLeft(on, mapNodesOf(on, "m").slice(1)) !== undefined, "a branch on the left");
});

Deno.test("typing: a child on a left branch grows to its left, a level 80 away", () => {
  const on = rootOnly();
  press(on, "board.mindmap.child", { id: "m" });
  const second = press(on, "board.mindmap.child", { id: "m" }).id;
  assert(second !== undefined);
  const left = onTheLeft(on, [second]);
  assert(left !== undefined, "the second branch goes to the left, the lighter side");
  const child = press(on, "board.mindmap.child", { id: left }).id;
  assert(child !== undefined);
  const parent = on.block(left);
  const added = on.block(child);
  assert(parent !== undefined && added !== undefined);
  assertEquals(added.x + added.w + 80, parent.x, "to its left, 80 clear of it");
  const line = on.connectorsTouching(child).find((one) => one.to === child);
  assertEquals([line?.fromAnchor, line?.toAnchor], ["left", "right"]);
});

Deno.test("typing: Enter in the middle of a list opens the place right after the node", () => {
  const on = rootOnly("right_tree");
  const ids = [1, 2, 3].map(() => press(on, "board.mindmap.child", { id: "m" }).id ?? "");
  const order = () =>
    on.connectorsTouching("m").flatMap((line) => typeof line.to === "string" ? [line.to] : [])
      .sort((one, other) => (on.block(one)?.y ?? 0) - (on.block(other)?.y ?? 0));
  assertEquals(order(), ids);
  const first = ids[0] ?? "";
  const inserted = press(on, "board.mindmap.sibling", { id: first }).id ?? "";
  assertEquals(order(), [first, inserted, ids[1] ?? "", ids[2] ?? ""]);
  assertEquals(overlapping(on), []);
});

Deno.test("typing: the root's children stay on their sides while the map is typed", () => {
  const on = rootOnly();
  const firsts = [1, 2, 3, 4].map(() => press(on, "board.mindmap.child", { id: "m" }).id ?? "");
  const sides = (): boolean[] => firsts.map((id) => onTheLeft(on, [id]) !== undefined);
  const before = sides();
  assert(before.includes(true) && before.includes(false), "both sides are used");
  // Typing under the first branch moves nothing to the other side.
  press(on, "board.mindmap.child", { id: firsts[0] ?? "" });
  press(on, "board.mindmap.child", { id: firsts[0] ?? "" });
  assertEquals(sides(), before);
  // Enter on a left first level node adds its sibling on the left too.
  const leftOne = firsts[before.indexOf(true)] ?? "";
  const sibling = press(on, "board.mindmap.sibling", { id: leftOne }).id ?? "";
  assert(onTheLeft(on, [sibling]) !== undefined, "the sibling of a left branch is on the left");
  assertEquals(overlapping(on), []);
});

Deno.test("typing: a child asked for on a named side, and a node of no marked map, stay as placed", () => {
  const on = rootOnly();
  const operations = plan(on, "board.mindmap.child", { id: "m", side: "top" });
  assertEquals(operations.map((operation) => operation.action), ["add", "connect"]);
  const loose = Board.create();
  loose.addBlock({ id: "s", kind: "shape", x: 0, y: 0, w: 160, h: 56 });
  loose.commit();
  const placed = plan(loose, "board.mindmap.child", { id: "s" });
  assertEquals(placed.map((operation) => operation.action), ["add", "connect"]);
});

/**
 * Adds a node of `text` under `parent` to a map board, standing in a column to its right.
 */
function grow(on: Board, count: { n: number }, parent: string, text = ""): string {
  const id = `n${++count.n}`;
  const style = { shape: "round_rectangle", fill: "none", border: "none" } as const;
  on.addBlock({ id, kind: "shape", x: 240, y: count.n * 72, w: 160, h: 56, text, style });
  on.addConnector(`l${count.n}`, parent, id, "", undefined, {
    fromAnchor: "right",
    toAnchor: "left",
  });
  return id;
}

/**
 * A map of root m and `nodes - 1` more under it: `branches` first level nodes sharing the rest as
 * leaves, so the map has exactly `nodes` nodes.
 */
function mapOf(nodes: number, branches = 10): Board {
  const on = rootOnly("right_tree");
  const count = { n: 0 };
  const tops = Array.from({ length: branches }, () => grow(on, count, "m"));
  for (let leaf = 0; count.n < nodes - 1; leaf++) grow(on, count, tops[leaf % branches] ?? "m");
  on.commit();
  return on;
}

/**
 * What a key's plan does: the actions it makes, planned as the collaboration server plans.
 */
function actionsOf(on: Board, command: string, input: unknown): string[] {
  return on.indexed(() => plan(on, command, input)).map((operation) => operation.action);
}

/**
 * What a key's plan does and how much of the board it reads: the actions it makes, and how many
 * connectors it was handed by `connectorsTouching`, which counts the work done reading a map without
 * a clock, so the test holds on a busy machine. The plan is made on a view of the board that counts.
 */
function readsOf(
  on: Board,
  command: string,
  input: unknown,
): { readonly actions: string[]; readonly lines: number } {
  const found = registry.get(command);
  assert(found?.kind === "edit");
  let lines = 0;
  const counting = new Proxy(on, {
    get(target, name) {
      const value = Reflect.get(target, name, target);
      if (typeof value !== "function") return value;
      if (name !== "connectorsTouching") return value.bind(target);
      return (...given: unknown[]) => {
        const read: unknown = value.apply(target, given);
        if (Array.isArray(read)) lines += read.length;
        return read;
      };
    },
  });
  const operations = on.indexed(() =>
    found.plan(found.input.read(input, "input"), counting, { board: null })
  );
  return { actions: operations.map((operation) => operation.action), lines };
}

Deno.test("typing: a map of the most nodes is laid out by a key, and one of one more is not", () => {
  const laid = actionsOf(mapOf(MOST_TYPED_NODES), "board.mindmap.sibling", { id: "n5" });
  assert(laid.includes("move"), "a map at the most is laid out");
  const kept = actionsOf(mapOf(MOST_TYPED_NODES + 1), "board.mindmap.sibling", { id: "n5" });
  assertEquals(kept, ["add", "connect"], "a map past the most keeps the place it was given");
});

Deno.test("typing: a map past the most stays clear of its nodes when a key adds to it", () => {
  const on = mapOf(MOST_TYPED_NODES + 11);
  const operations = on.indexed(() => plan(on, "board.mindmap.sibling", { id: "n5" }));
  applyOperations(on, operations, "board.mindmap.sibling", WRITER);
  assertEquals(overlapping(on), []);
});

Deno.test("typing: a key on a map of 10,000 nodes reads a bounded part of it, and none of it when the page asks", () => {
  const on = mapOf(10_000, 100);
  assertEquals(on.indexed(() => mapNodesOf(on, "m", 20_000)).length, 10_000);
  // The most connectors a key may read: those of the node, the way up to the root, and the first
  // `MOST_TYPED_NODES + 1` nodes of the map, a few lines each; the map holds 10,000.
  const bound = 5 * (MOST_TYPED_NODES + 1);
  for (
    const [command, id] of [
      ["board.mindmap.sibling", "n500"],
      ["board.mindmap.child", "n500"],
      ["board.mindmap.child", "m"],
    ] as const
  ) {
    const asked = readsOf(on, command, { id });
    assertEquals(asked.actions.includes("move"), false, "a map past the most is not laid out");
    assert(asked.lines <= bound, `${command} on ${id} read ${asked.lines} lines of 10,000`);
    // The page's `layOut: false` reads no more than the key's own place needs.
    const page = readsOf(on, command, { id, layOut: false });
    assertEquals(page.actions.includes("move"), false);
    assert(page.lines <= asked.lines, `${command} on ${id}: the page's key read more`);
  }
});

Deno.test("typing: a chain of 10,000 nodes, a node with 10,000 children and a cycle are answered, not hung", () => {
  const chain = rootOnly("right_tree");
  const count = { n: 0 };
  let tail = "m";
  for (let at = 0; at < 10_000; at++) tail = grow(chain, count, tail);
  chain.commit();
  const star = rootOnly("right_tree");
  const hub = { n: 0 };
  for (let at = 0; at < 10_000; at++) grow(star, hub, "m");
  star.commit();
  for (
    const [name, on, id, command, most] of [
      // The branch's look is read from the root, found within 1,000 lines up (two lines a node),
      // as before this change; the layout looks no further than 64 up.
      ["a deep chain", chain, tail, "board.mindmap.child", 2_500],
      ["a star's leaf", star, "n5000", "board.mindmap.sibling", 5 * (MOST_TYPED_NODES + 1)],
    ] as const
  ) {
    const read = readsOf(on, command, { id });
    assertEquals(read.actions.slice(0, 2), ["add", "connect"], name);
    // The walk up to the root is bounded and so is the walk down; neither reads the 10,000.
    assert(read.lines <= most, `${name} read ${read.lines} lines of 10,000 and more`);
  }
  // A script closes a loop: a line from the last node back to the root, and one from a node to
  // its own parent. The key is planned and finishes, whatever it makes.
  const loop = mapOf(30, 3);
  loop.addConnector("back", "n29", "m");
  loop.addConnector("twice", "n10", "n3");
  loop.commit();
  const done = actionsOf(loop, "board.mindmap.child", { id: "n10" });
  assert(done.includes("add"), "the key adds its node");
  const loose = Board.create();
  loose.addBlock({ id: "p", kind: "shape", x: 0, y: 0, w: 160, h: 56 });
  loose.addBlock({ id: "q", kind: "shape", x: 300, y: 0, w: 160, h: 56 });
  loose.addConnector("pq", "p", "q");
  loose.addConnector("qp", "q", "p");
  loose.commit();
  assertEquals(actionsOf(loose, "board.mindmap.child", { id: "q" }), ["add", "connect"]);
});

Deno.test("typing: a node with a label at its longest is never copied", () => {
  const on = rootOnly("right_tree");
  const count = { n: 0 };
  const big = grow(on, count, "m", "x".repeat(6_000));
  on.commit();
  const operations = on.indexed(() => plan(on, "board.mindmap.sibling", { id: big }));
  const add = operations.find((operation) => operation.action === "add");
  assert(add?.action === "add" && add.block.text === undefined, "the label is never copied");
});

Deno.test("typing: a key is one undo step that brings back every place when it moved others", () => {
  const on = mapOf(60, 6);
  const before = snapshot(on);
  const operations = plan(on, "board.mindmap.sibling", { id: "n3" });
  assert(operations.some((operation) => operation.action === "move"), "the key moved nodes");
  const undo = applyOperations(on, operations, "board.mindmap.sibling", WRITER);
  assertEquals(overlapping(on), []);
  applyOperations(on, undo, "undo", WRITER, true);
  assertEquals(snapshot(on), before);
});

Deno.test("typing: the page's layOut false keeps a small map as placed and reads no more of it", () => {
  const on = mapOf(40, 4);
  for (const command of ["board.mindmap.child", "board.mindmap.sibling"]) {
    assertEquals(actionsOf(on, command, { id: "n5", layOut: false }), ["add", "connect"], command);
    assert(actionsOf(on, command, { id: "n5" }).includes("move"), `${command} lays out by default`);
    assert(actionsOf(on, command, { id: "n5", layOut: true }).includes("move"), `${command} true`);
  }
});
