/**
 * @module
 * A board's layers read by name in the core's own commands (#135, ADR-0134, ADR-0377): a block
 * added with `board.block.add` names its layer by name, in any case, as the layer's id, or with no
 * layer for Default; a name no layer has is refused with missing, and hostile names are ordinary
 * names no layer has. The layers plugin's commands, which make and change layers, are tested
 * through the app's composition (`apps/desktop/plugins/tests/layerCommands.test.ts`).
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import { CommandError, createRegistry, namedLayer } from "../module.ts";
import { onNamedLayer } from "../src/namedLayers.ts";

const registry = createRegistry();

/**
 * A board with the layers Notes and Top above Default.
 */
function board(): Board {
  const made = Board.create();
  made.setLayer({ id: "notes", name: "Notes", z: "V1", hidden: false, locked: false });
  made.setLayer({ id: "top", name: "Top", z: "V2", hidden: false, locked: false });
  made.commit();
  return made;
}

/**
 * The code a plan is refused with.
 */
function refused(run: () => unknown): string {
  return assertThrows(run, CommandError).reason;
}

const STICKY = { id: "s9", kind: "sticky" as const, x: 0, y: 0, w: 9, h: 9 };

Deno.test("onNamedLayer: a new block's layer by name, by id, or none for Default", () => {
  const on = board();
  assertEquals(onNamedLayer({ ...STICKY, layer: "TOP" }, on).layer, "top");
  assertEquals(Object.hasOwn(onNamedLayer({ ...STICKY, layer: "default" }, on), "layer"), false);
  assertEquals(onNamedLayer(STICKY, on), STICKY);
  assertEquals(refused(() => onNamedLayer({ ...STICKY, layer: "Nowhere" }, on)), "missing");
  assertEquals(namedLayer(on, "notes").id, "notes");
});

Deno.test("board.block.add: a block added on a layer by name is planned on its id", () => {
  const on = board();
  const command = registry.get("board.block.add");
  assert(command?.kind === "edit");
  const input = command.input.read({ block: { ...STICKY, layer: "Notes" } }, "input");
  const added = command.plan(input, on, { board: null });
  assertEquals(added[0]?.action === "add" ? added[0].block.layer : "", "notes");
});

Deno.test("hostile: prototype names are names no layer has, refused with missing", async () => {
  const on = board();
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(refused(() => namedLayer(on, word)), "missing", word);
      assertEquals(refused(() => onNamedLayer({ ...STICKY, layer: word }, on)), "missing", word);
    }
  });
});
