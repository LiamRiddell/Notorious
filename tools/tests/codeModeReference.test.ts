// The plugin packages' model parts join first, as the reference tool joins them (ADR-0368).
import "../../apps/desktop/plugins/modelJoin.ts";
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { createRegistry, toolName } from "@notorious/commands";
import { ApiCatalog, BOARD_KINDS, exampleInput, pathOf } from "@notorious/mcp-code-mode";
import { CORE_PLUGIN_PACKAGES } from "../../apps/desktop/plugins/core.ts";
import {
  CODE_MODE_REFERENCE_PATH,
  renderCodeModeReference,
  shippedAgentCommands,
} from "../codeModeReference.ts";

/**
 * The Code Mode API kept in step with the shipped registry (ADR-0413): the reference is what the
 * registry writes, every command an agent may be offered has exactly one method, every example
 * reads, the catalog finds everyday commands, and the preamble stays small.
 */
const root = new URL("../../", import.meta.url);
const offered = shippedAgentCommands();
const catalog = new ApiCatalog(offered);

Deno.test("code mode reference: the checked-in file is exactly what the registry writes", async () => {
  const have = await Deno.readTextFile(new URL(CODE_MODE_REFERENCE_PATH, root));
  assertEquals(have, renderCodeModeReference(), "run `deno task code-mode:reference`");
});

Deno.test("code mode reference: every offered command has one method, and no app or view command", () => {
  const text = renderCodeModeReference();
  const named = [...text.matchAll(/Tool: ([a-z_]+)\./g)].map((match) => match[1]);
  assertEquals(named.length, offered.length);
  assertEquals(new Set(named).size, offered.length);
  const hidden = createRegistry(CORE_PLUGIN_PACKAGES).list()
    .filter((command) => command.kind === "app" || command.kind === "view");
  assert(hidden.length > 0);
  for (const command of hidden) assert(!named.includes(toolName(command.name)), command.name);
});

Deno.test("code mode reference: every board.* command is of a board kind or board scoped, and none makes a board root", () => {
  for (const command of offered) {
    if (!command.name.startsWith("board.")) continue;
    // A content read (board.table.rows.read) is a vault command naming one board; it keeps its
    // name, and sits on notorious.board(id) like the rest.
    const scoped = command.kind === "vault" && command.boardScoped === true;
    assert(BOARD_KINDS.has(command.kind) || scoped, command.name);
    assertEquals(pathOf(command).onBoard, true, command.name);
  }
  assertFalse(/readonly board: BoardApi/.test(renderCodeModeReference()), "a stray `board` root");
});

Deno.test("code mode reference: board scoped content reads are methods of one board", () => {
  const text = renderCodeModeReference();
  for (const name of ["rows.read", "rows.query"]) {
    assertStringIncludes(text, `notorious.board(boardId).table.${name}(`);
  }
});

Deno.test("code mode reference: every shipped command's example reads through its schema", () => {
  for (const command of offered) {
    // A script is not asked for the board of a command on one board: `notorious.board(id)` sets it.
    const named = command.kind === "vault" && pathOf(command).onBoard
      ? { board: "01JD3Z8Q4M5N6P7R8S9T0V1W2X" }
      : {};
    command.input.read(Object.assign({}, exampleInput(command), named), "example");
  }
});

/**
 * Ten everyday requests and the command each needs (design spike, experiments/searchDebug.ts).
 */
const EVERYDAY: readonly (readonly [string, string])[] = [
  ["move blocks into a frame", "board.frame.wrap"],
  ["add a sticky note", "board.block.add"],
  ["connect two blocks with an arrow", "board.connector.add"],
  ["change sticky color", "board.block.style"],
  ["lock blocks", "board.block.lock"],
  ["read the blocks on a board", "board.block.read"],
  ["undo", "board.history.undo"],
  ["search the vault", "vault.search"],
  ["add a comment", "board.comment.add"],
  ["align blocks left", "board.block.align"],
];

Deno.test("code mode reference: the right command is in the top two for 9 of 10 everyday queries", () => {
  const found = EVERYDAY.filter(([query, want]) =>
    catalog.search(query, 2).some((hit) => hit.name === want)
  );
  assert(found.length >= 9, `found ${found.length}: ${found.map(([query]) => query).join("; ")}`);
});
