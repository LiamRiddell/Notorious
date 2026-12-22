/**
 * @module
 * Tests of the command line of `deno task launch:media`, the script's tool calls and the loader.
 */
import { assertEquals, assertThrows } from "@std/assert";
import { ArgumentError } from "@notorious/validation/errors";
import { readOptions, SHOT_NAMES } from "../main.ts";
import { GROUP_QUESTION, mediaScript, toolCallFor } from "../mediaScript.ts";
import { groupingCommands } from "../demoBoard.ts";
import { chooseReply } from "../scriptedModel.ts";
import { isMediaPlaywright, loadPlaywright, PlaywrightMissingError } from "../playwrightLoader.ts";

Deno.test("readOptions: defaults, and each option read", () => {
  const defaults = readOptions([]);
  assertEquals(defaults.origin, "http://127.0.0.1:47600");
  assertEquals(defaults.only, SHOT_NAMES);
  const set = readOptions([
    "--only",
    "hero, clip2",
    "--origin",
    "http://127.0.0.1:1",
    "--out",
    "x",
  ]);
  assertEquals(set.only, ["hero", "clip2"]);
  assertEquals(set.origin, "http://127.0.0.1:1");
});

Deno.test("readOptions: an unknown option, a unknown shot or a missing value is refused by name", () => {
  assertThrows(() => readOptions(["--nope", "x"]), ArgumentError, "unknown option");
  assertThrows(() => readOptions(["--only", "hero,__proto__"]), ArgumentError, "unknown shot");
  assertThrows(() => readOptions(["--only"]), ArgumentError, "needs a value");
  assertThrows(() => readOptions(["--out", "--only"]), ArgumentError, "needs a value");
  assertThrows(() => readOptions(["--only", ""]), ArgumentError, "unknown shot");
});

Deno.test("toolCallFor: call_tool naming the registered tool, with the board added to its input", () => {
  const call = toolCallFor("board1", {
    command: "board.block.move",
    input: { id: "a", x: 1, y: 2 },
  });
  assertEquals(call, {
    name: "call_tool",
    arguments: { name: "board_block_move", arguments: { board: "board1", id: "a", x: 1, y: 2 } },
  });
  // An input cannot replace the board the turn is on... it can only add fields, so a board in the
  // input is the script's own and wins by coming last.
  const sneaky = toolCallFor("b", { command: "x.y", input: { board: "other" } });
  assertEquals(Reflect.get(Object(sneaky.arguments["arguments"]), "board"), "other");
});

Deno.test("mediaScript: the grouping question gets every grouping command, then words with no tools", () => {
  const script = mediaScript("b1", "b2");
  const first = chooseReply(script, [{ role: "user", text: GROUP_QUESTION }]);
  // Three frame adds, then one batch holding every move and reparent.
  assertEquals(first.toolCalls.length, 4);
  const batch = Object(first.toolCalls[3]?.arguments);
  assertEquals(
    Reflect.get(Object(Reflect.get(batch, "arguments")), "commands").length,
    groupingCommands().length - 3,
  );
  const second = chooseReply(script, [{ role: "user", text: GROUP_QUESTION }, {
    role: "assistant",
    text: "",
  }]);
  assertEquals(second.toolCalls.length, 0);
});

Deno.test("isMediaPlaywright: the part of the package the scripts use, and nothing else", () => {
  assertEquals(isMediaPlaywright({ chromium: { launch: () => null } }), true);
  assertEquals(isMediaPlaywright({ chromium: {} }), false);
  assertEquals(isMediaPlaywright(null), false);
  assertEquals(isMediaPlaywright("playwright"), false);
});

Deno.test("loadPlaywright: a missing install is a named error", async () => {
  let refused: unknown = null;
  try {
    await loadPlaywright("file:///no/such/folder/index.mjs");
  } catch (error) {
    refused = error;
  }
  assertEquals(refused instanceof PlaywrightMissingError, true);
});
