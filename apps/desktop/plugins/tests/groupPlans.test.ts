/**
 * @module
 * The groups plugin's plans called directly and through its commands (#188, ADR-0126, ADR-0392):
 * what `planGroup` and `planUngroup` edit and refuse, and how `board.block.group` and
 * `board.block.ungroup` read their input, with ordinary, boundary and hostile arguments. The plans
 * read a real board, so they are tested with the app's composition; how a group's move, resize and
 * arrange reach its members is the core's (`packages/commands/tests/groupPlans.test.ts`).
 */
import "#sticky-kind";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { Board, MAX_COORDINATE } from "@notorious/model";
import { MAX_GROUP_MEMBERS } from "@notorious/model/blocks";
import type { BoardOperation } from "@notorious/protocol";
import { CommandError, createRegistry, InputError } from "@notorious/commands";
import type { GroupCommand } from "@notorious/app/plugin";
import { GROUPS_COMMANDS, planGroup, planUngroup } from "@notorious/plugin-groups/commands";

const registry = createRegistry([GROUPS_COMMANDS]);

/**
 * The names the page's shared rows run the plugin's commands by (`GroupCommand`), which must stay
 * the plugin's own names.
 */
const ROW_NAMES: readonly GroupCommand[] = [
  "board.block.group",
  "board.block.ungroup",
  "app.selection.group",
  "app.selection.ungroup",
];

/**
 * A board with stickies a, b and c, a frame f holding sticky d, and group g around a and b.
 */
function board(): Board {
  const made = Board.create();
  made.addBlock({ id: "a", kind: "sticky", x: 0, y: 0, w: 200, h: 200 });
  made.addBlock({ id: "b", kind: "sticky", x: 300, y: 0, w: 200, h: 200 });
  made.addBlock({ id: "c", kind: "sticky", x: 0, y: 300, w: 200, h: 200 });
  made.addBlock({ id: "f", kind: "frame", x: 0, y: 1000, w: 800, h: 400 });
  made.addBlock({ id: "d", kind: "sticky", x: 100, y: 1100, w: 200, h: 200, parent: "f" });
  made.addBlock({ id: "g", kind: "group", x: 0, y: 0, w: 500, h: 200 });
  for (const id of ["a", "b"]) made.setParent(id, "g");
  made.commit();
  return made;
}

/**
 * The code a plan is refused with.
 */
function refusal(plan: () => unknown): string {
  return assertThrows(plan, CommandError).reason;
}

/**
 * The edits command `name` plans for `input` on `made`, read through its schema first.
 */
function planned(name: string, made: Board, input: unknown): readonly BoardOperation[] {
  const command = registry.get(name);
  assert(command?.kind === "edit");
  return command.plan(command.input.read(input, "input"), made, { board: null });
}

Deno.test("group plans: grouping adds the group around them, then parents and stacks them", () => {
  // c and group g both sit on the board; c is named twice and counted once.
  const plan = planGroup({ blocks: ["c", "g", "c"], id: "m" }, board());
  const [add, ...rest] = plan;
  assert(add?.action === "add");
  const { z, ...box } = add.block;
  assertEquals(box, { id: "m", kind: "group", x: 0, y: 0, w: 500, h: 500 });
  assert(typeof z === "string" && z.length > 0);
  assertEquals(rest.filter((edit) => edit.action === "parent"), [
    { action: "parent", id: "c", parent: "m" },
    { action: "parent", id: "g", parent: "m" },
  ]);
  // The rest restack the members into one run under the new group's key.
  for (const edit of rest) assert(edit.action === "parent" || edit.action === "z", edit.action);
});

Deno.test("group plans: a new group takes a fresh id when none is given", () => {
  const plan = planGroup({ blocks: ["c", "g"] }, board());
  const add = plan[0];
  assert(add?.action === "add");
  assert(!["a", "b", "c", "d", "f", "g"].includes(add.block.id));
});

Deno.test("group plans: grouping refuses what cannot be grouped, by name", () => {
  const made = board();
  made.setLocked("c", true, null);
  assertEquals(refusal(() => planGroup({ blocks: ["a"] }, made)), "invalid");
  assertEquals(refusal(() => planGroup({ blocks: ["c", "c"] }, made)), "invalid");
  assertEquals(refusal(() => planGroup({ blocks: ["g", "missing"] }, made)), "missing");
  assertEquals(refusal(() => planGroup({ blocks: ["g", "f"] }, made)), "invalid");
  assertEquals(refusal(() => planGroup({ blocks: ["g", "c"] }, made)), "locked_block");
  // d sits in frame f and g on the board.
  assertEquals(refusal(() => planGroup({ blocks: ["g", "d"] }, made)), "invalid");
  assertEquals(refusal(() => planGroup({ blocks: ["a", "b"], id: "g" }, made)), "exists");
  const many = Array.from({ length: MAX_GROUP_MEMBERS + 1 }, (_, at) => `x${at}`);
  assertEquals(refusal(() => planGroup({ blocks: many }, made)), "too_large");
});

Deno.test("group plans: blocks farther apart than a block can be wide are refused", () => {
  const made = Board.create();
  made.addBlock({ id: "a", kind: "sticky", x: -MAX_COORDINATE, y: 0, w: 200, h: 200 });
  made.addBlock({ id: "b", kind: "sticky", x: MAX_COORDINATE - 200, y: 0, w: 200, h: 200 });
  assertEquals(refusal(() => planGroup({ blocks: ["a", "b"] }, made)), "invalid");
});

Deno.test("group plans: ungrouping removes each group once, and refuses anything else", () => {
  const made = board();
  assertEquals(planUngroup(made, ["g", "g"]), [{ action: "remove", id: "g" }]);
  assertEquals(planUngroup(made, []), []);
  assertEquals(refusal(() => planUngroup(made, ["a"])), "bad_block");
  assertEquals(refusal(() => planUngroup(made, ["missing"])), "missing");
  made.setLocked("g", true, null);
  assertEquals(refusal(() => planUngroup(made, ["g"])), "locked_block");
});

Deno.test("group commands: the plugin's commands plan as its plans do", () => {
  const made = board();
  const grouped = planned("board.block.group", made, { blocks: ["c", "g"], id: "m" });
  assertEquals(grouped, planGroup({ blocks: ["c", "g"], id: "m" }, made));
  assertEquals(planned("board.block.ungroup", made, { groups: ["g"] }), [
    { action: "remove", id: "g" },
  ]);
  assertEquals(GROUPS_COMMANDS.plugin, "groups");
  assertEquals(GROUPS_COMMANDS.commands.map((command) => command.name), [...ROW_NAMES]);
});

Deno.test("group commands: input out of shape is refused before anything is planned", () => {
  const made = board();
  const shapes: [string, unknown][] = [
    ["board.block.group", { blocks: ["a"] }],
    ["board.block.group", { blocks: ["a", "a"] }],
    ["board.block.group", { blocks: "a,b" }],
    ["board.block.group", { blocks: ["a", "b"], id: "" }],
    ["board.block.ungroup", { groups: [] }],
    ["board.block.ungroup", { groups: ["g", "g"] }],
    ["board.block.ungroup", {}],
  ];
  for (const [name, input] of shapes) {
    assertThrows(() => planned(name, made, input), InputError, undefined, JSON.stringify(input));
  }
  const many = Array.from({ length: MAX_GROUP_MEMBERS + 1 }, (_, at) => `x${at}`);
  assertThrows(() => planned("board.block.group", made, { blocks: many }), InputError);
});

Deno.test("hostile: group plans read prototype words as ids that are not there", async () => {
  const made = board();
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(refusal(() => planGroup({ blocks: [word, "c"] }, made)), "missing", word);
      assertEquals(refusal(() => planUngroup(made, [word])), "missing", word);
    }
  });
});
