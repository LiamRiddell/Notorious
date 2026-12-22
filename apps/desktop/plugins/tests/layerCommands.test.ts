/**
 * @module
 * The layer commands (#135, ADR-0134): add, rename, arrange, hide, lock and remove a layer by its
 * name, and move blocks to a layer with everything they hold, each planned against a board and
 * checked through its schema. Names are read in any case and with look-alike letters; Default is
 * never hidden, locked or removed; arranging under a Default never moved keys every layer again;
 * undo edits put every change back; a hidden layer's blocks are out of Select all and a marquee,
 * and a locked layer's are taken as locked; hostile names and ids are refused before any plan.
 * They are the layers plugin's (`@notorious/plugin-layers`, ADR-0377), planned against a real board
 * here, where the app's composition may reach both the plugin and the model. A new block's layer by
 * name is the core's (`packages/commands/tests/namedLayers.test.ts`).
 */
import "#sticky-kind";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import { type BoardOperation, DEFAULT_LAYER_ID, MAX_LAYERS } from "@notorious/protocol";
import {
  boardSelectionSource,
  CommandError,
  createRegistry,
  InputError,
  inverseOf,
  planAll,
  planArea,
} from "@notorious/commands";
import { LAYERS_COMMANDS, planLayerArrange } from "@notorious/plugin-layers/commands";

const registry = createRegistry([LAYERS_COMMANDS]);

/**
 * A board with stickies s1 and s2, frame f holding note n, and the layers Notes and Top above
 * Default.
 */
function board(): Board {
  const made = Board.create();
  made.addBlock({ id: "s1", kind: "sticky", x: 0, y: 0, w: 200, h: 200 });
  made.addBlock({ id: "s2", kind: "sticky", x: 300, y: 0, w: 200, h: 200 });
  made.addBlock({ id: "f", kind: "frame", x: 0, y: 400, w: 600, h: 400 });
  made.addBlock({ id: "n", kind: "note", x: 20, y: 440, w: 320, h: 180, parent: "f" });
  made.setLayer({ id: "notes", name: "Notes", z: "V1", hidden: false, locked: false });
  made.setLayer({ id: "top", name: "Top", z: "V2", hidden: false, locked: false });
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
    if (edit.action === "layer") on.setLayer(edit.layer);
    else if (edit.action === "layerRemove") on.removeLayer(edit.id);
    else if (edit.action === "blockLayer") on.setBlockLayer(edit.id, edit.layer);
  }
  return undo;
}

/**
 * The code a plan is refused with.
 */
function refused(run: () => unknown): string {
  return assertThrows(run, CommandError).reason;
}

/**
 * The board's layer names from the bottom up.
 */
function names(on: Board): string[] {
  return on.layers().map((layer) => layer.name);
}

Deno.test("layer commands: add at the top, rename, hide and lock by name in any case", () => {
  const on = board();
  const added = plan(on, "board.layer.add", { name: "Sketches" });
  assert(added[0]?.action === "layer");
  assert(/^l[a-z0-9]{12}$/.test(added[0].layer.id), added[0].layer.id);
  apply(on, added);
  assertEquals(names(on), ["Default", "Notes", "Top", "Sketches"]);
  apply(on, plan(on, "board.layer.rename", { name: "NOTES", to: "Ideas" }));
  apply(on, plan(on, "board.layer.set_hidden", { name: "ideas", hidden: true }));
  apply(on, plan(on, "board.layer.set_locked", { name: "Top", locked: true }));
  assertEquals(on.layer("notes"), {
    id: "notes",
    name: "Ideas",
    z: "V1",
    hidden: true,
    locked: false,
  });
  assertEquals(on.layer("top")?.locked, true);
  // Asking for what is already so plans nothing.
  assertEquals(plan(on, "board.layer.set_hidden", { name: "Ideas", hidden: true }), []);
  assertEquals(plan(on, "board.layer.rename", { name: "Top", to: "Top" }), []);
  // Default can be renamed and shown, never hidden, locked or removed.
  apply(on, plan(on, "board.layer.rename", { name: "Default", to: "Base" }));
  assertEquals(plan(on, "board.layer.set_hidden", { name: "Base", hidden: false }), []);
  assertEquals(
    refused(() => plan(on, "board.layer.set_hidden", { name: "Base", hidden: true })),
    "invalid",
  );
  assertEquals(
    refused(() => plan(on, "board.layer.set_locked", { name: "Base", locked: true })),
    "invalid",
  );
  assertEquals(refused(() => plan(on, "board.layer.remove", { name: "base" })), "invalid");
});

Deno.test("layer commands: a taken name, a missing layer and the limit are refused by name", () => {
  const on = board();
  for (const name of ["notes", "Nоtes", "Ｔｏｐ"]) {
    assertEquals(refused(() => plan(on, "board.layer.add", { name })), "exists", name);
  }
  assertEquals(
    refused(() => plan(on, "board.layer.rename", { name: "Top", to: "notes" })),
    "exists",
  );
  const inputs: Record<string, unknown> = {
    "board.layer.rename": { name: "Missing", to: "X" },
    "board.layer.remove": { name: "Missing" },
    "board.layer.set_hidden": { name: "Missing", hidden: true },
  };
  for (const [name, input] of Object.entries(inputs)) {
    assertEquals(refused(() => plan(on, name, input)), "missing", name);
  }
  const lost = { ids: ["gone"], layer: "Top" };
  assertEquals(refused(() => plan(on, "board.block.move_to_layer", lost)), "missing");
  for (let index = on.layers().length; index < MAX_LAYERS; index++) {
    apply(on, plan(on, "board.layer.add", { name: `Layer ${index}` }));
  }
  assertEquals(refused(() => plan(on, "board.layer.add", { name: "One more" })), "too_large");
});

Deno.test("layer commands: arrange to the front, back and one place, or to a place", () => {
  const on = board();
  apply(on, plan(on, "board.layer.arrange", { name: "Notes", to: "front" }));
  assertEquals(names(on), ["Default", "Top", "Notes"]);
  apply(on, plan(on, "board.layer.arrange", { name: "Notes", to: "backward" }));
  assertEquals(names(on), ["Default", "Notes", "Top"]);
  assertEquals(plan(on, "board.layer.arrange", { name: "Top", to: "front" }), []);
  apply(on, plan(on, "board.layer.arrange", { name: "Top", place: 1 }));
  assertEquals(names(on), ["Default", "Top", "Notes"]);
  // Under a Default never moved no key fits, so every layer is keyed again in the new order.
  const under = plan(on, "board.layer.arrange", { name: "Notes", to: "back" });
  assert(under.length >= 2, JSON.stringify(under));
  apply(on, under);
  assertEquals(names(on), ["Notes", "Default", "Top"]);
  apply(on, plan(on, "board.layer.arrange", { name: "Default", place: 99 }));
  assertEquals(names(on), ["Notes", "Top", "Default"]);
  assertEquals(refused(() => planLayerArrange(on, "Top", {})), "invalid");
  assertEquals(refused(() => planLayerArrange(on, "Top", { to: "back", place: 0 })), "invalid");
});

Deno.test("layer commands: blocks move with what they hold, and only those not there", () => {
  const on = board();
  const moved = plan(on, "board.block.move_to_layer", { ids: ["f", "s1"], layer: "top" });
  assertEquals(moved.map((edit) => edit.action === "blockLayer" ? edit.id : "").toSorted(), [
    "f",
    "n",
    "s1",
  ]);
  apply(on, moved);
  assertEquals([on.layerOf("n")?.id, on.layerOf("s1")?.id], ["top", "top"]);
  assertEquals(plan(on, "board.block.move_to_layer", { ids: ["s1"], layer: "Top" }), []);
  apply(on, plan(on, "board.block.move_to_layer", { ids: ["s1"], layer: "default" }));
  assertEquals(on.storedLayerOf("s1"), null, "Default stores nothing");
  // A layer no layer is named is added first, at the top.
  const fresh = plan(on, "board.block.move_to_layer", { ids: ["s2"], layer: "Fresh" });
  assertEquals(fresh.map((edit) => edit.action), ["layer", "blockLayer"]);
  apply(on, fresh);
  assertEquals([names(on).at(-1), on.layerOf("s2")?.name], ["Fresh", "Fresh"]);
});

Deno.test("layer commands: each change is put back by its undo edits", () => {
  const on = board();
  const before = JSON.stringify([on.layers(), [...on.blocks().values()]]);
  const undo: BoardOperation[][] = [];
  undo.push(apply(on, plan(on, "board.block.move_to_layer", { ids: ["s1", "f"], layer: "Notes" })));
  undo.push(apply(on, plan(on, "board.layer.add", { name: "Extra" })));
  undo.push(apply(on, plan(on, "board.layer.arrange", { name: "Notes", to: "back" })));
  undo.push(apply(on, plan(on, "board.layer.set_locked", { name: "Top", locked: true })));
  undo.push(apply(on, plan(on, "board.layer.remove", { name: "Notes" })));
  assertEquals(on.layerOf("s1")?.id, DEFAULT_LAYER_ID);
  for (const edits of undo.toReversed()) apply(on, edits);
  assertEquals(JSON.stringify([on.layers(), [...on.blocks().values()]]), before);
});

Deno.test("layer selection: a hidden layer is out of Select all and a marquee; a locked one is locked", () => {
  const on = board();
  on.setBlockLayer("s1", "notes");
  on.setBlockLayer("f", "top");
  on.setLayer({ id: "notes", name: "Notes", z: "V1", hidden: true, locked: false });
  on.setLayer({ id: "top", name: "Top", z: "V2", hidden: false, locked: true });
  const source = boardSelectionSource(on);
  assertEquals(source.item("s1")?.concealed, true);
  assertEquals([source.item("f")?.locked, source.item("n")?.locked], [true, true]);
  assertEquals(planAll(source).selection, ["s2"]);
  const area = planArea(source, [], { x: -10, y: -10, w: 2000, h: 2000 }, "touch", false);
  assertEquals(area.selection, ["s2"]);
});

Deno.test("hostile: names, ids and inputs out of shape are refused before any plan", async () => {
  const on = board();
  for (const name of ["", " Top", "To​p", "‮pot", "x".repeat(101), "x".repeat(1_000_000)]) {
    assertThrows(() => plan(on, "board.layer.add", { name }), InputError);
  }
  assertThrows(() => plan(on, "board.layer.arrange", { name: "Top", place: -1 }), InputError);
  assertThrows(() => plan(on, "board.layer.arrange", { name: "Top", place: 0.5 }), InputError);
  assertThrows(() => plan(on, "board.layer.arrange", { name: "Top", to: "sideways" }), InputError);
  assertThrows(
    () => plan(on, "board.block.move_to_layer", { ids: ["bad id!"], layer: "Top" }),
    InputError,
  );
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      apply(on, plan(on, "board.block.move_to_layer", { ids: ["s2"], layer: word }));
      assertEquals(on.layerOf("s2")?.name, word);
    }
  });
});
