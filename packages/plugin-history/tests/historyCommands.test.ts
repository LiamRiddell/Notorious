/**
 * The history plugin's commands (ADR-0378): the four restore and writer-undo commands and the list
 * of changes (#4348), which an agent scoped to one board is offered, the plans and the list only
 * reading, the three app commands on the mark of where the person last looked (#4330), which no
 * agent is offered, and the History panel's three view commands; every one owned by the history manifest, so its switch gates them for people and
 * agents alike; and their inputs, the core's, refusing a hostile board, point, writer or time by
 * name without touching Object.prototype.
 */
import "#every-plugin-model";
import "#plugin-words";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import {
  BOARD_RESTORE_INPUT,
  createRegistry,
  InputError,
  WRITER_UNDO_INPUT,
} from "@notorious/commands";
import { pluginOfCommand } from "@notorious/plugins";
import {
  HISTORY_COMMANDS,
  HISTORY_LOOK_COMMANDS,
  HISTORY_VAULT_COMMANDS,
  HISTORY_VIEW_COMMANDS,
} from "../src/historyCommands.ts";

const BOARD = "01JB8Q00000000000000000BRD";

Deno.test("history commands: the board, look and view commands, all the plugin's", () => {
  assertEquals(HISTORY_COMMANDS.plugin, "history");
  assertEquals(HISTORY_VAULT_COMMANDS.map((command) => [command.name, command.effect]), [
    ["vault.board.restore.plan", "read"],
    ["vault.board.restore", "write"],
    ["vault.board.writer.undo.plan", "read"],
    ["vault.board.writer.undo", "write"],
    ["vault.board.changed.list", "read"],
  ]);
  assert(HISTORY_VAULT_COMMANDS.every((command) => command.boardScoped === true));
  assertEquals(HISTORY_LOOK_COMMANDS.map((command) => [command.name, command.kind]), [
    ["app.history.look", "app"],
    ["app.history.look.clear", "app"],
    ["app.history.look.restore", "app"],
  ]);
  assertEquals(HISTORY_VIEW_COMMANDS.map((command) => command.name), [
    "app.history.toggle",
    "app.history.view",
    "app.history.back",
  ]);
  for (const command of HISTORY_COMMANDS.commands) {
    assertEquals(pluginOfCommand(command.name), "history", command.name);
  }
});

Deno.test("history commands: they join a registry once and leave no shared command out", () => {
  const shared = createRegistry();
  for (const command of HISTORY_COMMANDS.commands) {
    assertEquals(shared.get(command.name), undefined, `${command.name} is no longer shared`);
  }
  const composed = createRegistry([HISTORY_COMMANDS]);
  for (const command of HISTORY_COMMANDS.commands) {
    assert(composed.get(command.name) === command, command.name);
  }
});

Deno.test("history commands: a restore names its point by index or time, and a hostile one is refused", () => {
  assertEquals(BOARD_RESTORE_INPUT.read({ board: BOARD, index: -1 }, "input").index, -1);
  assertEquals(BOARD_RESTORE_INPUT.read({ board: BOARD, time: 0 }, "input").time, 0);
  const hostile: unknown[] = [
    { board: "<script>alert(1)</script>", index: 0 },
    { board: BOARD.toLowerCase(), index: 0 },
    { board: `${BOARD}0`, index: 0 },
    { board: BOARD, index: 1.5 },
    { board: BOARD, index: -2 },
    { board: BOARD, index: "0" },
    { board: BOARD, time: -1 },
    { board: BOARD, time: Number.NaN },
    ...PROTOTYPE_WORDS.map((word) => ({ board: word, index: 0 })),
  ];
  for (const input of hostile) {
    assertThrows(() => BOARD_RESTORE_INPUT.read(input, "input"), InputError, undefined);
  }
});

Deno.test("history commands: an author undo names the writer exactly, and a hostile one is refused", () => {
  const read = WRITER_UNDO_INPUT.read(
    { board: BOARD, kind: "agent", name: "Scout", since: 0 },
    "input",
  );
  assertEquals([read.kind, read.name, read.since], ["agent", "Scout", 0]);
  const hostile: unknown[] = [
    { board: BOARD, kind: "robot", name: "Scout", since: 0 },
    { board: BOARD, kind: "agent", name: "", since: 0 },
    { board: BOARD, kind: "agent", name: "a".repeat(5_000), since: 0 },
    { board: BOARD, kind: "agent", name: "Scout", since: -1 },
    { board: BOARD, kind: "agent", name: "Scout", since: Number.POSITIVE_INFINITY },
    { board: "../escape", kind: "person", name: "Ada", since: 0 },
  ];
  for (const input of hostile) {
    assertThrows(() => WRITER_UNDO_INPUT.read(input, "input"), InputError);
  }
});

Deno.test("history commands: prototype words as input change nothing", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      for (const command of HISTORY_COMMANDS.commands) {
        try {
          command.input.read({ [word]: true, board: word, index: word, name: word }, "input");
        } catch (error) {
          assertEquals(error instanceof InputError, true);
        }
      }
    }
  });
});
