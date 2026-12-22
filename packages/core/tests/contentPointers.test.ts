/**
 * What a block's content view opens (#1666): the document the block's own pointer names, of the
 * first type its kind accepts; a block that points at none, a kind that takes no content, a
 * missing block and ids named like inherited properties open nothing; and the plugin version a
 * type's steps reach, or nothing for a type no plugin registers or whose plugin is off.
 */
import { assertEquals, assertRejects } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { FIXTURE_CARDS } from "#content-fixtures";
import { Board, type ContentTypePart, joinContentType } from "@notorious/model";
import { BLOCK_DEFINITIONS, defineBlock } from "@notorious/model/blocks";
import { joinModelParts } from "@notorious/model/plugin";
import { newId } from "@notorious/vault";
import { IOError } from "@notorious/validation/errors";
import {
  contentPluginOf,
  contentViewPlugin,
  pointedContent,
  vaultFloorOf,
} from "../src/contentPointers.ts";
import { VaultFloors } from "../src/vaultFloors.ts";

/**
 * A stand-in for the table, as the tables plugin's model part joins it: a note's rules, pointing
 * at a dataset.
 */
const POINTING = defineBlock({
  ...BLOCK_DEFINITIONS.note,
  kind: "table",
  fields: { ...BLOCK_DEFINITIONS.note.fields, content: ["dataset"] },
});
joinModelParts([{
  plugin: "tables",
  release: "0.15.0",
  version: 1,
  blockKinds: ["table"],
  commands: { names: [], prefixes: [] },
  kinds: [POINTING],
  migrations: [],
}]);

const STEPPED: ContentTypePart = {
  ...FIXTURE_CARDS,
  type: "steppedCards",
  steps: [
    { from: 1, describe: "one", migrate: () => [] },
    { from: 2, describe: "two", migrate: () => [] },
  ],
};
joinContentType("timers", FIXTURE_CARDS);
joinContentType("voting", STEPPED);

Deno.test("content pointers: the block's own pointer names the document, of its kind's type", () => {
  const board = Board.create();
  const asset = newId();
  board.addBlock({ id: "t1", kind: "table", x: 0, y: 0, w: 200, h: 100 });
  board.addBlock({ id: "t2", kind: "table", x: 0, y: 200, w: 200, h: 100 });
  board.addBlock({ id: "n1", kind: "note", x: 300, y: 0, w: 200, h: 100 });
  board.setContent("t1", { asset });
  board.commit("blocks");
  assertEquals(pointedContent(board, "t1"), { document: asset, type: "dataset" });
  assertEquals(pointedContent(board, "t2"), null, "a block that points at none");
  assertEquals(pointedContent(board, "n1"), null, "a kind that takes no content");
  assertEquals(pointedContent(board, "missing"), null);
  assertEquals(pointedContent(undefined, "t1"), null, "a board not open");
  for (const word of PROTOTYPE_WORDS) assertEquals(pointedContent(board, word), null, word);
});

Deno.test("content pointers: the installed version is the one the type's steps reach", () => {
  const on = () => true;
  assertEquals(contentPluginOf(FIXTURE_CARDS.type, on), { owner: "timers", installed: 1 });
  assertEquals(contentPluginOf("steppedCards", on)?.installed, 3);
  assertEquals(contentPluginOf("nobodysType", on), null);
  assertEquals(contentPluginOf("__proto__", on), null);
  // The owning plugin off opens nothing of its content.
  assertEquals(contentPluginOf(FIXTURE_CARDS.type, (plugin) => plugin !== "timers"), null);
});

Deno.test("content pointers: the floor is the one the vault's signed ledger counts, with its window (ADR-0408)", async () => {
  const thread = (floors: VaultFloors) => ({ readFloors: () => Promise.resolve(floors) });
  const signed = thread(
    new VaultFloors([
      { plugin: "tables", version: 3, window: true },
      { plugin: "constructor", version: 2, window: false },
    ]),
  );
  assertEquals(await vaultFloorOf(signed, "tables"), { floor: 3, window: true });
  // A plugin the ledger sets no floor for, a prototype name included, has none and no window.
  assertEquals(await vaultFloorOf(signed, "timers"), { floor: 0, window: false });
  for (const word of PROTOTYPE_WORDS.filter((each) => each !== "constructor")) {
    assertEquals(await vaultFloorOf(signed, word), { floor: 0, window: false }, word);
  }
  assertEquals(
    await vaultFloorOf(signed, "constructor"),
    { floor: 2, window: false },
    "a plugin's own name, read as data",
  );
  // A board with no vault worker has no floor; a vault that fails to answer is not read as 0.
  assertEquals(await vaultFloorOf(null, "tables"), { floor: 0, window: false });
  const failing = {
    readFloors: () => Promise.reject(new IOError({ message: "the vault moved" })),
  };
  await assertRejects(() => vaultFloorOf(failing, "tables"), IOError);
});

Deno.test("vault floors: each row's version by plugin, and the plugins whose window is open", () => {
  const floors = new VaultFloors([
    { plugin: "tables", version: 3, window: true },
    { plugin: "stamps", version: 2, window: false },
  ]);
  assertEquals([...floors], [["tables", 3], ["stamps", 2]]);
  assertEquals([...floors.open], ["tables"]);
  assertEquals([...new VaultFloors()], []);
});

Deno.test("content pointers: a type no plugin reads says why, by what the person can do about it (ADR-0434 §7)", () => {
  const host = (off: readonly string[] = [], held: readonly string[] = []) => ({
    isEnabled: (plugin: string) => !off.includes(plugin),
    isHeld: (plugin: string) => held.includes(plugin),
  });
  assertEquals(contentViewPlugin(FIXTURE_CARDS.type, host()), { owner: "timers", installed: 1 });
  // The plugin off is Plugin off, and held back as unreleased is Unreleased, never Plugin off.
  assertEquals(contentViewPlugin(FIXTURE_CARDS.type, host(["timers"])), {
    unavailable: "plugin_off",
  });
  assertEquals(contentViewPlugin(FIXTURE_CARDS.type, host(["timers"], ["timers"])), {
    unavailable: "unreleased",
  });
  // A type no plugin here registers was made by a version this build has not heard of: Newer.
  assertEquals(contentViewPlugin("nobodysType", host()), { unavailable: "newer" });
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(contentViewPlugin(word, host()), { unavailable: "newer" }, word);
    assertEquals(contentViewPlugin(word, host([word], [word])), { unavailable: "newer" }, word);
  }
});
