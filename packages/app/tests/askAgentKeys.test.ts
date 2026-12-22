/**
 * @module
 * The key of the agent chat (#107, #3079): Ctrl+J (Cmd+J on macOS) toggles the chat wherever the
 * keyboard is, and it is the only command that binds it. No key remains for the retired Ask an
 * agent bar (`app.agent.ask`). The chat's key appears on the shortcuts sheet under Navigation.
 */
import { assert, assertEquals } from "@std/assert";
import { chordLabel } from "@notorious/commands";
import { APP_KEY_MAP } from "../src/keyboard/appKeys.ts";
import { sheetRows } from "../src/keyboard/shortcutSheet.ts";
import { keyBoard } from "./keyboardHelpers.ts";
import "./aiAgentStandIns.ts";

Deno.test("chat keys: Ctrl+J toggles the chat on the board and while an edit is open", () => {
  const board = keyBoard({ selection: ["n1"] });
  assertEquals(board.press("j", { ctrlKey: true }), "handled");
  const editing = keyBoard({ selection: ["n1"], editing: true });
  assertEquals(editing.press("j", { ctrlKey: true }), "handled");
  assertEquals(board.log, ["chat toggle"]);
  assertEquals(editing.log, ["chat toggle"]);
});

Deno.test("chat keys: a bare J, Ctrl+Shift+J and Alt+Ctrl+J do not toggle", () => {
  const board = keyBoard({ selection: [] });
  for (
    const modifiers of [{}, { ctrlKey: true, shiftKey: true }, { ctrlKey: true, altKey: true }]
  ) {
    board.press("j", modifiers);
  }
  assert(!board.log.some((line) => line.startsWith("chat")), board.log.join());
});

Deno.test("chat keys: on macOS Cmd+J toggles and Ctrl+J does not", () => {
  const mac = keyBoard({}, "macos");
  assertEquals(mac.press("j", { metaKey: true }), "handled");
  assertEquals(mac.press("j", { ctrlKey: true }), "ignored");
  assertEquals(mac.log, ["chat toggle"]);
});

Deno.test("chat keys: the key map has Ctrl+J for app.chat.toggle only, and no retired command has a key", () => {
  const owners = APP_KEY_MAP.all().filter((each) => chordLabel(each.chord) === "Ctrl J");
  assertEquals(owners.map((each) => each.command), ["app.chat.toggle"]);
  assertEquals(APP_KEY_MAP.label("app.chat.toggle"), "Ctrl J");
  assertEquals(APP_KEY_MAP.label("app.agent.ask"), undefined);
  assert(!APP_KEY_MAP.all().some((each) => each.command.startsWith("app.agent.")));
});

Deno.test("chat keys: the shortcuts sheet lists the chat with Ctrl+J under Navigation and no Ask an agent", () => {
  const rows = sheetRows(APP_KEY_MAP, "windows");
  const row = rows.find((each) => each.id.startsWith("app.chat.toggle:"));
  assertEquals(row?.category, "Navigation");
  assertEquals(row?.keys[0]?.label, "Ctrl J");
  assert(!rows.some((each) => each.title === "Ask an agent"));
  assert(!rows.some((each) => each.id.startsWith("app.agent.ask")));
});
