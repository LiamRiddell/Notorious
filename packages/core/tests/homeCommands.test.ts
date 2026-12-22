/**
 * @module
 * Home's commands (#1732, ADR-0446): the view and the sort are kept for the open vault on this
 * device and answered back, each vault its own; a board's details are read from the tree and its
 * summary. Hostile: an unknown view or sort refused by the schema, no vault open, a board the
 * vault does not hold, a stored value that no longer reads, more vaults than are kept, and names
 * with control characters and prototype words.
 */
import { assert, assertEquals, assertRejects, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { createRegistry, InputError } from "@notorious/commands";
import { MAX_HOME_VAULTS, readBoardAddress } from "@notorious/protocol";
import { MemoryAppState } from "@notorious/vault";
import { InvalidOperationError, NotFoundError } from "@notorious/validation/errors";
import type { TreeEntry } from "@notorious/model";
import { deviceSetting, deviceStateOf } from "../src/deviceState.ts";
import { HOME_COMMAND_NAMES, madeAtOf, runHomeCommand, withChoice } from "../src/homeCommands.ts";

const VAULT = "01JB8Q00000000000000000VZT";
const OTHER = "01JB8Q00000000000000000XYZ";
const BOARD = "01JB8Q0000000000000000BRD1";

const PROJECT: TreeEntry = {
  id: "1@1",
  kind: "project",
  name: "Japan",
  parent: null,
  index: 0,
  documentId: null,
};
const TRIP: TreeEntry = {
  id: "2@1",
  kind: "board",
  name: "Trip\u0007",
  parent: "1@1",
  index: 0,
  documentId: BOARD,
};

/**
 * A host over a fresh device state, the open vault `vault`.
 */
function host(vault: string | null = VAULT, state = deviceStateOf(new MemoryAppState())) {
  return {
    state,
    vault,
    boards: () =>
      Promise.resolve({
        entries: [PROJECT, TRIP],
        summaries: {
          [BOARD]: { blocks: 12, notes: 3, editedAt: "2026-11-19T10:00:00.000Z", tiles: [] },
        },
      }),
  };
}

Deno.test("home commands: the view and the sort are kept for the vault and answered", async () => {
  const home = host();
  assertEquals(await runHomeCommand("app.home.view", { view: "list" }, home), {
    view: "list",
    sort: "opened",
    starredOnly: false,
  });
  assertEquals(
    await runHomeCommand("app.home.sort", { sort: "name", starredOnly: true }, home),
    { view: "list", sort: "name", starredOnly: true },
  );
  // Another vault keeps its own, and the first's stays.
  const other = { ...home, vault: OTHER };
  assertEquals(await runHomeCommand("app.home.view", { view: "grid" }, other), {
    view: "grid",
    sort: "opened",
    starredOnly: false,
  });
  assertEquals(await runHomeCommand("app.home.sort", { sort: "made" }, home), {
    view: "list",
    sort: "made",
    starredOnly: false,
  });
});

Deno.test("home commands: a board's details from the tree and its summary", async () => {
  const details = await runHomeCommand("app.board.details", { board: BOARD }, host());
  assertEquals(details, {
    board: BOARD,
    name: "Trip\u0007",
    project: "Japan",
    madeAt: madeAtOf(BOARD),
    editedAt: "2026-11-19T10:00:00.000Z",
    blocks: 12,
    notes: 3,
    folder: `docs/${BOARD}`,
  });
});

Deno.test("home commands: no vault open, and a board the vault does not hold, are refused", async () => {
  await assertRejects(
    () => runHomeCommand("app.home.view", { view: "grid" }, host(null)),
    InvalidOperationError,
  );
  for (const board of ["01JB8Q00000000000000000NOP", ...PROTOTYPE_WORDS]) {
    await assertRejects(
      () => runHomeCommand("app.board.details", { board }, host()),
      NotFoundError,
    );
  }
});

Deno.test("home commands: an unknown view or sort, or a board that is no id, is refused by the schema", () => {
  const registry = createRegistry();
  for (const name of HOME_COMMAND_NAMES) assert(registry.get(name) !== undefined, name);
  // A read that throws is the schema's refusal.
  const read = (name: string, input: unknown) => {
    try {
      registry.get(name)?.input.read(input, "input");
      return true;
    } catch (error) {
      if (!(error instanceof InputError)) throw error;
      return false;
    }
  };
  assertEquals(read("app.home.view", { view: "table" }), false);
  assertEquals(read("app.home.view", { view: "grid", extra: 1 }), false);
  assertEquals(read("app.home.sort", { sort: "__proto__" }), false);
  assertEquals(read("app.board.details", { board: "../docs" }), false);
  assertEquals(read("app.home.sort", { sort: "changed", starredOnly: false }), true);
});

Deno.test("home commands: a stored value that no longer reads is taken as none", async () => {
  const appState = new MemoryAppState();
  await appState.setSetting(deviceSetting("home.choices"), "{not json");
  const home = host(VAULT, deviceStateOf(appState));
  assertEquals(await runHomeCommand("app.home.view", { view: "list" }, home), {
    view: "list",
    sort: "opened",
    starredOnly: false,
  });
});

Deno.test("home commands: past the bound the vault changed longest ago is let go", () => {
  const many: Record<string, { view: "grid" }> = {};
  for (let at = 0; at < MAX_HOME_VAULTS; at++) {
    many[`01JB8Q000000000000000${String(at).padStart(5, "0")}`] = { view: "grid" };
  }
  const kept = withChoice(many, VAULT, { view: "list" });
  assertEquals(Object.keys(kept).length, MAX_HOME_VAULTS);
  assertEquals(Object.keys(kept).at(-1), VAULT);
  assert(!Object.hasOwn(kept, "01JB8Q00000000000000000000"), "the oldest went");
});

Deno.test("home commands: open in a new window and copy link answer a board the vault holds", async () => {
  assertEquals(await runHomeCommand("app.board.open_in_new_window", { board: BOARD }, host()), {
    board: BOARD,
    window: "here",
  });
  const copied = await runHomeCommand("app.board.copy_link", { board: BOARD }, host());
  assertEquals(copied, { board: BOARD, link: `notorious://boards/${BOARD}` });
  // The link reads back to the same board.
  assert("link" in copied);
  assertEquals(readBoardAddress(copied.link), BOARD);
});

Deno.test("home commands: open in a new window and copy link refuse a board that is not in the vault", async () => {
  const gone = [
    "01JB8Q00000000000000000NOP",
    // A project's own id is not a board's.
    PROJECT.id,
    ...PROTOTYPE_WORDS,
    "\u0000",
    "x".repeat(10_000),
  ];
  for (const name of ["app.board.open_in_new_window", "app.board.copy_link"]) {
    for (const board of gone) {
      await assertRejects(() => runHomeCommand(name, { board }, host()), NotFoundError, "", board);
    }
    await assertRejects(
      () => runHomeCommand(name, { board: BOARD }, host(null)),
      InvalidOperationError,
    );
    // A vault moved while open leaves no board to name.
    const moved = { ...host(), boards: () => Promise.resolve({ entries: [] }) };
    await assertRejects(() => runHomeCommand(name, { board: BOARD }, moved), NotFoundError);
  }
});

Deno.test("home commands: the board commands' schemas refuse an id that is no id", () => {
  const registry = createRegistry();
  for (const name of ["app.board.open_in_new_window", "app.board.copy_link"]) {
    const command = registry.get(name);
    assert(command !== undefined, name);
    assertEquals(command.kind, "app");
    command.input.read({ board: BOARD }, "input");
    for (const board of ["../docs", "", "01jb8q0000000000000000brd1", ...PROTOTYPE_WORDS]) {
      assertThrows(() => command.input.read({ board }, "input"), InputError, "", board);
    }
    assertThrows(() => command.input.read({ board: BOARD, extra: 1 }, "input"), InputError);
  }
});
