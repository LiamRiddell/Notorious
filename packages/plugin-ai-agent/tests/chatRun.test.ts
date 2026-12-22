/**
 * @module
 * The one path every request for a shape takes (agent chat step 4): `runChatCommand` reads the
 * input against the command's schema, asks the machine, and refuses by name when it cannot. The
 * hostile paths a person or an agent takes: a prototype name, a width out of range, both of two
 * exclusive fields, a saved chat that does not exist, a shape the screen does not offer, every
 * command from every state with the plugin's store, and a command that is not one of the chat's.
 */
import "#plugin-words";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { InputError } from "@notorious/commands";
import { PageCommandError } from "@notorious/app/plugin";
import { CHAT_COMMAND_NAMES } from "../src/chatCommands.ts";
import { CHAT_HANDLERS } from "../src/chatHandlers.ts";
import { runChatCommand } from "../src/chatRun.ts";
import { ChatStore, DOCK_WIDTH_DEFAULT } from "../src/chatStore.ts";

/**
 * A store with a board on show (`board`) or a screen without a canvas.
 */
function store(screen: "board" | "plain" = "board"): ChatStore {
  const made = new ChatStore();
  made.setScreen(screen);
  return made;
}

Deno.test("toggle opens the bar into the panel and the panel back to the bar", () => {
  const chat = store();
  const opened = runChatCommand("app.chat.toggle", {}, chat);
  assertEquals(opened.outcome?.state.shape, "floating");
  runChatCommand("app.chat.toggle", {}, chat);
  assertEquals(chat.snapshot().shape.shape, "bar");
});

Deno.test("each command does what it says on a board", () => {
  const chat = store();
  runChatCommand("app.chat.expand", {}, chat);
  assertEquals(chat.snapshot().shape.shape, "floating");
  runChatCommand("app.chat.dock", {}, chat);
  assertEquals(chat.snapshot().shape.shape, "docked");
  runChatCommand("app.chat.float", {}, chat);
  assertEquals(chat.snapshot().shape.shape, "floating");
  runChatCommand("app.chat.full_screen", {}, chat);
  assertEquals(chat.snapshot().shape.shape, "fullScreen");
  runChatCommand("app.chat.leave", {}, chat);
  assertEquals(chat.snapshot().shape.shape, "floating");
  runChatCommand("app.chat.collapse", {}, chat);
  assertEquals(chat.snapshot().shape.shape, "bar");
  runChatCommand("app.chat.open", { shape: "docked" }, chat);
  assertEquals(chat.snapshot().shape.shape, "docked");
  runChatCommand("app.chat.close", {}, chat);
  assertEquals(chat.snapshot().shape.shape, "bar");
});

Deno.test("a missing input is an empty one, so an agent that sends nothing still toggles", () => {
  const chat = store();
  runChatCommand("app.chat.toggle", undefined, chat);
  assertEquals(chat.snapshot().shape.shape, "floating");
});

Deno.test("float without a canvas and dock in a narrow window are refused by name, and nothing changes", () => {
  const plain = store("plain");
  runChatCommand("app.chat.open", {}, plain);
  const before = plain.snapshot();
  const floated = assertThrows(() => runChatCommand("app.chat.float", {}, plain), PageCommandError);
  assert(floated.message.includes("app.chat.float") && floated.message.includes("no board"));
  assert(plain.snapshot() === before);
  const narrow = store();
  narrow.setNarrow(true);
  const docked = assertThrows(() => runChatCommand("app.chat.dock", {}, narrow), PageCommandError);
  assert(docked.message.includes("too narrow"));
  assertEquals(narrow.snapshot().shape.shape, "bar");
});

Deno.test("leave with the chat closed is refused by name", () => {
  const plain = store("plain");
  assertThrows(() => runChatCommand("app.chat.leave", {}, plain), PageCommandError, "not open");
});

Deno.test("open names a shape the screen offers, or is refused", () => {
  const plain = store("plain");
  assertThrows(
    () => runChatCommand("app.chat.open", { shape: "floating" }, plain),
    PageCommandError,
  );
  assertThrows(() => runChatCommand("app.chat.open", { shape: "bar" }, plain), PageCommandError);
  runChatCommand("app.chat.open", { shape: "full_screen" }, plain);
  assertEquals(plain.snapshot().shape.shape, "fullScreen");
});

Deno.test("open of a saved chat is refused by name: there are none yet", () => {
  const chat = store();
  const refused = assertThrows(
    () => runChatCommand("app.chat.open", { chat: "abc" }, chat),
    PageCommandError,
  );
  assert(refused.message.includes("no saved chats"));
  assertEquals(chat.snapshot().shape.shape, "bar");
});

Deno.test("resize sets the width and reset gives the default back", () => {
  const chat = store();
  assertEquals(runChatCommand("app.chat.resize", { width: 480 }, chat).width, 480);
  assertEquals(chat.snapshot().width, 480);
  assertEquals(runChatCommand("app.chat.resize", { reset: true }, chat).width, DOCK_WIDTH_DEFAULT);
});

Deno.test("resize with both fields, neither, a width out of range or reset false is refused", () => {
  const chat = store();
  for (const input of [{ width: 480, reset: true }, {}, { reset: false }]) {
    assertThrows(() => runChatCommand("app.chat.resize", input, chat), PageCommandError);
  }
  for (const input of [{ width: 100 }, { width: 5000 }, { width: Number.NaN }, { width: "480" }]) {
    assertThrows(() => runChatCommand("app.chat.resize", input, chat), InputError);
  }
  assertEquals(chat.snapshot().width, DOCK_WIDTH_DEFAULT);
});

Deno.test("hostile input is refused by name for every command, with no change and no pollution", () => {
  for (const name of CHAT_COMMAND_NAMES) {
    for (const word of PROTOTYPE_WORDS) {
      const chat = store();
      const before = chat.snapshot();
      assertThrows(() => runChatCommand(name, { [word]: 1 }, chat), InputError, undefined, name);
      assert(chat.snapshot() === before, `${name} with ${word} changed nothing`);
    }
    assertThrows(() => runChatCommand(name, "text", store()), InputError, undefined, name);
  }
  assertEquals(Object.hasOwn(Object.prototype, "toggle"), false);
});

Deno.test("a name that is not one of the chat's is refused by name", () => {
  for (
    const name of [
      "app.chat.send",
      "app.chat.nothing",
      "__proto__",
      "toString",
      "",
      "board.block.move",
    ]
  ) {
    assertThrows(() => runChatCommand(name, {}, store()), PageCommandError, undefined, name);
  }
});

/**
 * Runs `command` and says whether it was refused by name; any other failure is a fault and throws.
 */
function refusedByName(command: () => unknown): boolean {
  try {
    command();
    return false;
  } catch (error) {
    assert(error instanceof PageCommandError, String(error));
    return true;
  }
}

/**
 * The commands that answer a card, undo a turn and turn asking on or off, which take an input.
 */
const APPROVAL_COMMANDS: readonly string[] = [
  "app.chat.approve",
  "app.chat.deny",
  "app.chat.turn.undo",
  "app.chat.turn.redo",
  "app.chat.turn.show",
  "app.chat.ask",
];

Deno.test("every command from every state ends in a shape the screen offers, never throws anything but a named refusal", () => {
  const starts = ["bar", "floating", "docked", "full_screen"] as const;
  const cases = (["board", "plain"] as const).flatMap((screen) =>
    [false, true].flatMap((narrow) =>
      CHAT_COMMAND_NAMES.filter((name) =>
        // The commands that take an id (a step, a request, a turn) or a choice are tried with theirs
        // in their own tests (turnCommands.test.ts, stepGroup.test.tsx).
        !name.startsWith("app.chat.context.") && name !== "app.chat.step.show" &&
        !APPROVAL_COMMANDS.includes(name)
      ).flatMap((name) => starts.map((start) => ({ screen, narrow, name, start })))
    )
  );
  for (const { screen, narrow, name, start } of cases) {
    const chat = store(screen);
    chat.setNarrow(narrow);
    refusedByName(() => runChatCommand("app.chat.open", { shape: start }, chat));
    refusedByName(() =>
      runChatCommand(name, name === "app.chat.resize" ? { reset: true } : {}, chat)
    );
    const shape = chat.snapshot().shape;
    assert(
      shape.shape === "closed" || shape.shape === "bar" || !(narrow && shape.shape === "docked"),
      `${name} from ${start} on ${screen} narrow ${narrow} left ${shape.shape}`,
    );
  }
});

Deno.test("the page handlers are one per command and run the same path", () => {
  assertEquals(Object.keys(CHAT_HANDLERS).sort(), [...CHAT_COMMAND_NAMES].sort());
  for (const word of PROTOTYPE_WORDS) assertEquals(Object.hasOwn(CHAT_HANDLERS, word), false, word);
});
