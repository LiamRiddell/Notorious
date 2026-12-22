/**
 * @module
 * The comment commands through a registry (#208, ADR-0192; #209, ADR-0188): every edit plans, for
 * a good input on a board holding a thread with a reply and a resolved thread, edits a raw
 * `command` message may carry; every read builds the protocol request it names; the plugin owns
 * every command it hands in. Hostile: inputs that do not fit, prototype words as ids, oversized
 * text, and a thread that is not there. They are the comments plugin's
 * (`@notorious/plugin-comments`, ADR-0364), planned against a real board here, where the app's
 * composition may reach both the plugin and the model.
 */
import "#every-plugin-model";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import { MAX_COMMENT_TEXT, parseClientMessage } from "@notorious/protocol";
import { CommandError, createRegistry, InputError } from "@notorious/commands";
import { pluginOfCommand } from "@notorious/plugins";
import { COMMENT_COMMANDS, COMMENTS_COMMANDS } from "@notorious/plugin-comments/commands";

const BOARD = "01JB8Q00000000000000000BRD";
const registry = createRegistry([COMMENTS_COMMANDS]);

/**
 * A good input for each comment edit, on the board `board()` makes.
 */
const GOOD_INPUT: Readonly<Record<string, unknown>> = {
  "board.comment.add": { anchor: { type: "board", x: 1, y: 2 }, text: "Hello" },
  "board.comment.reply": { thread: "th1", text: "Hi" },
  "board.comment.edit": { thread: "th1", message: "m2", text: "Edited" },
  "board.comment.remove": { thread: "th1", message: "m2" },
  "board.comment.move": { thread: "th1", anchor: { type: "board", x: 50, y: 60 } },
  "board.comment.resolve": { thread: "th1" },
  "board.comment.reopen": { thread: "th2" },
  "board.comment.mark_read": { thread: "th1" },
  "board.comment.mark_unread": { thread: "th1" },
  "board.comment.mark_all_read": {},
};

/**
 * A board holding thread th1 by Ana with a reply by Ben, and th2, resolved, so each comment
 * command has one to change.
 */
function board(): Board {
  const made = Board.create();
  const first = { id: "m1", text: "First", mentions: [] };
  made.addComment("th1", { type: "board", x: 1, y: 1 }, first, { kind: "person", name: "Ana" }, 1);
  const second = { id: "m2", text: "Second", mentions: [] };
  made.replyComment("th1", second, { kind: "person", name: "Ben" }, 2);
  made.addComment("th2", { type: "board", x: 2, y: 2 }, first, { kind: "person", name: "Ana" }, 3);
  made.resolveComment("th2", true, { kind: "person", name: "Ben" }, 4);
  made.commit();
  return made;
}

Deno.test("comment commands: every edit plans edits a raw command message may carry", () => {
  const edits = COMMENT_COMMANDS.filter((command) => command.kind === "edit");
  assertEquals(edits.length, Object.keys(GOOD_INPUT).length, "an input for each edit");
  for (const command of edits) {
    const input = command.input.read(GOOD_INPUT[command.name], "input");
    const operations = command.plan(input, board(), { board: BOARD });
    assert(operations.length > 0, command.name);
    const parsed = parseClientMessage({
      type: "command",
      id: 1,
      board: BOARD,
      operations,
      note: null,
    });
    assert(parsed.ok, `${command.name}: ${parsed.ok ? "" : parsed.message}`);
  }
});

Deno.test("comment commands: every read builds the protocol request it names", () => {
  const inputs: Readonly<Record<string, unknown>> = {
    "board.comment.list": {},
    "board.comment.read": { threads: ["th1"] },
  };
  const reads = COMMENT_COMMANDS.filter((command) => command.kind === "request");
  assertEquals(reads.map((command) => command.name), Object.keys(inputs));
  for (const command of reads) {
    const request = command.request(command.input.read(inputs[command.name], "input"));
    assertEquals(request, { type: "read", blocks: [], comments: true });
    assert(parseClientMessage({ ...request, id: 1, board: BOARD }).ok, command.name);
  }
});

Deno.test("comment commands: each is the comments plugin's, once, and the view commands keep their key", () => {
  const names = COMMENT_COMMANDS.map((command) => command.name);
  assertEquals(new Set(names).size, names.length);
  for (const name of names) assertEquals(pluginOfCommand(name), "comments", name);
  assertEquals(registry.get("app.comments.toggle")?.keys, [{ keys: "Shift+C", when: "board" }]);
  assertEquals(registry.get("app.comment.add")?.kind, "view");
});

Deno.test("comment commands: hostile input is refused before any plan", () => {
  const add = registry.get("board.comment.add");
  assert(add?.kind === "edit");
  const anchor = { type: "board", x: 1, y: 2 };
  assertThrows(() => add.input.read({ anchor, text: "" }, "input"), InputError);
  assertThrows(
    () => add.input.read({ anchor, text: "x".repeat(MAX_COMMENT_TEXT + 1) }, "input"),
    InputError,
  );
  assertThrows(
    () => add.input.read({ anchor: { type: "nowhere" }, text: "Hi" }, "input"),
    InputError,
  );
  const reply = registry.get("board.comment.reply");
  assert(reply?.kind === "edit");
  for (const word of PROTOTYPE_WORDS) {
    // A prototype word is either refused by form or names no thread on the board.
    const refused = assertThrows(() => {
      const input = reply.input.read({ thread: word, text: "Hi" }, "input");
      reply.plan(input, board(), { board: BOARD });
    });
    assert(refused instanceof InputError || refused instanceof CommandError, word);
  }
  assertEquals(Object.getPrototypeOf({}), Object.prototype);
});
