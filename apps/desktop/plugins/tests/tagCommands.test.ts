/**
 * @module
 * The tag commands (#231, ADR-0123): create, rename, recolor and remove a tag by its name, and tag
 * and untag blocks, each planned against a board and checked through its schema. Names are read in
 * any case and with look-alike letters; tagging adds a missing tag first; blocks that take no tags
 * are left out and the whole is refused when none does; a ninth tag is refused; undo edits put
 * every change back; hostile names, colors and ids are refused before any plan. They are the tags
 * plugin's (`@notorious/plugin-tags`, ADR-0364), planned against a real board here, where the
 * app's composition may reach both the plugin and the model.
 */
import "../modelJoin.ts";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import type { BoardOperation } from "@notorious/protocol";
import { CommandError, createRegistry, InputError, inverseOf } from "@notorious/commands";
import { TAGS_COMMANDS } from "@notorious/plugin-tags/commands";

const registry = createRegistry([TAGS_COMMANDS]);

/**
 * A board with stickies s1 and s2 (s1 tagged Risk), a note n and the tags Risk (red) and Idea.
 */
function board(): Board {
  const made = Board.create();
  made.addBlock({ id: "s1", kind: "sticky", x: 0, y: 0, w: 200, h: 200 });
  made.addBlock({ id: "s2", kind: "sticky", x: 300, y: 0, w: 200, h: 200 });
  made.addBlock({ id: "n", kind: "note", x: 0, y: 400, w: 320, h: 180 });
  made.setTag({ id: "t1", name: "Risk", color: "red" });
  made.setTag({ id: "t2", name: "Idea", color: "green" });
  made.setBlockTag("s1", "t1", true);
  made.commit();
  return made;
}

/**
 * The edits command `name` plans for `input`, read through its schema first.
 */
function plan(on: Board, name: string, input: unknown): readonly BoardOperation[] {
  const command = registry.get(name);
  assert(command?.kind === "edit", name);
  return command.plan(command.input.read(input, "input"), on, { board: null });
}

/**
 * Applies edits to the board as the server does, answering the edits that undo them.
 */
function apply(on: Board, edits: readonly BoardOperation[]): BoardOperation[] {
  const undo: BoardOperation[] = [];
  for (const edit of edits) {
    undo.unshift(...inverseOf(on, edit));
    if (edit.action === "tag") on.setTag(edit.tag);
    else if (edit.action === "tagRemove") on.removeTag(edit.id);
    else if (edit.action === "blockTag") on.setBlockTag(edit.id, edit.tag, edit.on);
  }
  return undo;
}

/**
 * The code a plan is refused with.
 */
function refused(run: () => unknown): string {
  return assertThrows(run, CommandError).reason;
}

Deno.test("tag commands: create, rename and recolor by name in any case; remove", () => {
  const on = board();
  const created = plan(on, "board.tag.create", { name: "Blocker" });
  assert(created[0]?.action === "tag");
  assertEquals([created[0].tag.name, created[0].tag.color], ["Blocker", "gray"]);
  assert(/^t[a-z0-9]{12}$/.test(created[0].tag.id), created[0].tag.id);
  assertEquals(plan(on, "board.tag.rename", { name: "RISK", to: "Risks" }), [
    { action: "tag", tag: { id: "t1", name: "Risks", color: "red" } },
  ]);
  assertEquals(plan(on, "board.tag.rename", { name: "risk", to: "risk" }), [
    { action: "tag", tag: { id: "t1", name: "risk", color: "red" } },
  ], "a new case is a rename");
  assertEquals(plan(on, "board.tag.rename", { name: "Risk", to: "Risk" }), [], "no change");
  assertEquals(plan(on, "board.tag.recolor", { name: "Rіsk", color: "blue" }), [
    { action: "tag", tag: { id: "t1", name: "Risk", color: "blue" } },
  ]);
  assertEquals(plan(on, "board.tag.recolor", { name: "Risk", color: "red" }), []);
  assertEquals(plan(on, "board.tag.remove", { name: "idea" }), [{ action: "tagRemove", id: "t2" }]);
});

Deno.test("tag commands: a taken name and a missing tag are refused by name", () => {
  const on = board();
  assertEquals(refused(() => plan(on, "board.tag.create", { name: "risk" })), "exists");
  assertEquals(refused(() => plan(on, "board.tag.create", { name: "Rіsk" })), "exists");
  assertEquals(refused(() => plan(on, "board.tag.rename", { name: "Idea", to: "RISK" })), "exists");
  for (const name of ["board.tag.rename", "board.tag.recolor", "board.tag.remove"]) {
    const input = { name: "Gone", to: "Other", color: "red" };
    const keys = name === "board.tag.rename"
      ? ["name", "to"]
      : name.endsWith("recolor")
      ? ["name", "color"]
      : ["name"];
    const given = Object.fromEntries(keys.map((key) => [key, Reflect.get(input, key)]));
    assertEquals(refused(() => plan(on, name, given)), "missing", name);
  }
  assertEquals(
    refused(() => plan(on, "board.block.untag", { ids: ["s1"], name: "Gone" })),
    "missing",
  );
});

Deno.test("tag commands: tagging adds a missing tag first, skips carriers and other kinds", () => {
  const on = board();
  const edits = plan(on, "board.block.tag", { ids: ["s1", "s2", "n"], name: "Risk" });
  assertEquals(edits, [{ action: "blockTag", id: "s2", tag: "t1", on: true }], "s1 has it");
  const fresh = plan(on, "board.block.tag", { ids: ["s1"], name: "Blocker", color: "orange" });
  assert(fresh[0]?.action === "tag");
  assertEquals([fresh[0].tag.name, fresh[0].tag.color], ["Blocker", "orange"]);
  assertEquals(fresh[1], { action: "blockTag", id: "s1", tag: fresh[0].tag.id, on: true });
  assertEquals(
    refused(() => plan(on, "board.block.tag", { ids: ["n"], name: "Risk" })),
    "bad_block",
  );
  assertEquals(
    refused(() => plan(on, "board.block.tag", { ids: ["gone"], name: "Risk" })),
    "missing",
  );
  assertEquals(plan(on, "board.block.untag", { ids: ["s1", "s2", "n"], name: "risk" }), [
    { action: "blockTag", id: "s1", tag: "t1", on: false },
  ]);
});

Deno.test("tag commands: a sticky with eight tags refuses a ninth, the whole change with it", () => {
  const on = board();
  for (let index = 0; index < 7; index++) {
    on.setTag({ id: `k${index}`, name: `Theme ${index}`, color: "blue" });
    on.setBlockTag("s1", `k${index}`, true);
  }
  assertEquals(on.block("s1")?.tags?.length, 8);
  assertEquals(
    refused(() => plan(on, "board.block.tag", { ids: ["s2", "s1"], name: "Idea" })),
    "bad_block",
  );
});

Deno.test("tag commands: each change is put back by its undo edits", () => {
  const on = board();
  const before = JSON.stringify([on.tags(), on.block("s1")?.tags, on.block("s2")?.tags]);
  for (
    const [name, input] of [
      ["board.tag.create", { name: "New" }],
      ["board.tag.rename", { name: "Risk", to: "Hazard" }],
      ["board.tag.recolor", { name: "Risk", color: "violet" }],
      ["board.tag.remove", { name: "Risk" }],
      ["board.block.tag", { ids: ["s1", "s2"], name: "Fresh" }],
      ["board.block.untag", { ids: ["s1"], name: "Risk" }],
    ] as const
  ) {
    const undo = apply(on, plan(on, name, input));
    apply(on, undo);
    assertEquals(
      JSON.stringify([on.tags(), on.block("s1")?.tags, on.block("s2")?.tags]),
      before,
      name,
    );
  }
});

Deno.test("hostile: names, colors and ids out of shape are refused before any plan", () => {
  const on = board();
  const inputs: [string, unknown][] = [
    ["board.tag.create", { name: "" }],
    ["board.tag.create", { name: "x".repeat(61) }],
    ["board.tag.create", { name: " padded" }],
    ["board.tag.create", { name: "Ri‮sk" }],
    ["board.tag.create", { name: "<script>alert(1)</script>".slice(0, 60), color: "#ff0000" }],
    ["board.tag.create", { name: "New", color: "Red" }],
    ["board.tag.create", { name: "x".repeat(10_000_000) }],
    ["board.tag.create", { name: "New", extra: true }],
    ["board.block.tag", { ids: [], name: "Risk" }],
    ["board.block.tag", { ids: ["s1", "s1"], name: "Risk" }],
    ["board.block.tag", { ids: ["s 1"], name: "Risk" }],
    ...PROTOTYPE_WORDS.map((
      word,
    ): [string, unknown] => ["board.tag.recolor", { name: "Risk", color: word }]),
  ];
  for (const [name, input] of inputs) {
    let refusedByShape = false;
    try {
      plan(on, name, input);
    } catch (error) {
      refusedByShape = error instanceof InputError;
    }
    assert(refusedByShape, `${name} ${JSON.stringify(input).slice(0, 60)}`);
  }
  // Prototype words are ordinary names.
  for (const word of PROTOTYPE_WORDS) {
    const edits = plan(on, "board.tag.create", { name: word });
    assert(edits[0]?.action === "tag" && edits[0].tag.name === word, word);
  }
  // Script-shaped text is a name like any other, never markup.
  const script = plan(on, "board.tag.create", { name: "<img src=x onerror=alert(1)>" });
  assert(script[0]?.action === "tag");
});
