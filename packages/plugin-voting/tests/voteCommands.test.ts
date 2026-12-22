/**
 * @module
 * The commands that run a dot vote (#1010, ADR-0243): the request each plan carries, the defaults,
 * and the inputs they refuse, as the voting plugin hands them in (ADR-0364). Hostile: ids that are
 * not ids, too many dots, repeated or unknown kinds, prototype names.
 */
import "#plugin-words";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { createRegistry, InputError, type SelectionSource } from "@notorious/commands";
import {
  DEFAULT_DOTS,
  DEFAULT_VOTE_KINDS,
  VOTE_COMMANDS,
  voteRequestOf,
  VOTING_COMMANDS,
} from "../commands.ts";

const REGISTRY = createRegistry([VOTING_COMMANDS]);

/**
 * An empty board: a vote command's plan reads nothing of it.
 */
const EMPTY: SelectionSource = {
  item: () => undefined,
  items: () => [],
  descendantsOf: () => [],
  area: () => [],
  lasso: () => [],
};

/**
 * Plans one vote command for a writer that has `current` selected.
 */
function plan(name: string, raw: unknown, current: readonly string[] = ["n1"]) {
  const command = REGISTRY.selection(name);
  assert(command !== undefined, name);
  const input = command.input.read(raw, "input");
  return command.select(input, EMPTY, current);
}

Deno.test("vote commands: the plugin hands in the five, each a selection command that only reads", () => {
  assertEquals(VOTING_COMMANDS.plugin, "voting");
  assertEquals(
    VOTE_COMMANDS.map((command) => command.name),
    [
      "board.vote.start",
      "board.vote.place",
      "board.vote.take",
      "board.vote.end",
      "board.vote.cancel",
    ],
  );
  for (const command of VOTE_COMMANDS) {
    assertEquals(command.kind, "selection");
    assertEquals(command.effect, "read", command.name);
  }
  assert(Object.isFrozen(VOTE_COMMANDS) && Object.isFrozen(VOTING_COMMANDS));
});

Deno.test("vote commands: the request of a command by name is the one its plan carries", () => {
  for (
    const [name, raw] of [
      ["board.vote.start", { dots: 3, scope: "f1" }],
      ["board.vote.place", { id: "a" }],
      ["board.vote.take", { id: "a" }],
      ["board.vote.end", {}],
      ["board.vote.cancel", {}],
    ] as const
  ) {
    assertEquals(voteRequestOf(name, raw), plan(name, raw).vote, name);
  }
  // A name that is no vote command, prototype names among them, asks for nothing.
  for (
    const name of ["board.vote.", "board.vote.START", "board.selection.all", ...PROTOTYPE_WORDS]
  ) {
    assertEquals(voteRequestOf(name, {}), undefined, name);
  }
  // An input that does not fit is refused by name, as the command refuses it.
  assertThrows(() => voteRequestOf("board.vote.start", { dots: 0 }), InputError);
  assertThrows(() => voteRequestOf("board.vote.place", {}), InputError);
});

Deno.test("vote commands: start takes defaults for what it is not told", () => {
  assertEquals(plan("board.vote.start", {}).vote, {
    action: "start",
    dots: DEFAULT_DOTS,
    scope: "board",
    kinds: DEFAULT_VOTE_KINDS,
  });
  assertEquals(
    plan("board.vote.start", { dots: 20, scope: "f1", kinds: ["image"] }).vote,
    { action: "start", dots: 20, scope: "f1", kinds: ["image"] },
  );
  assertEquals(DEFAULT_DOTS, 5);
});

Deno.test("vote commands: each plan keeps the writer's selection and carries its request", () => {
  assertEquals(plan("board.vote.place", { id: "a" }).vote, { action: "place", block: "a" });
  assertEquals(plan("board.vote.take", { id: "a" }).vote, { action: "take", block: "a" });
  assertEquals(plan("board.vote.end", {}).vote, { action: "end" });
  assertEquals(plan("board.vote.cancel", {}).vote, { action: "cancel" });
  for (const name of REGISTRY.list().map((command) => command.name)) {
    if (!name.startsWith("board.vote.")) continue;
    const planned = plan(name, name.endsWith("place") || name.endsWith("take") ? { id: "a" } : {});
    assertEquals(planned.selection, ["n1"]);
    assertEquals(planned.dropped, []);
    assertEquals(REGISTRY.selection(name)?.votes, true);
  }
});

Deno.test("vote commands: dots from 1 to 20 are read, anything else is refused by name", () => {
  for (const dots of [1, 20]) assert(plan("board.vote.start", { dots }).vote !== undefined);
  const bad: unknown[] = [0, 21, -1, 1.5, "5", null, Number.NaN, Number.POSITIVE_INFINITY, [5]];
  for (const dots of bad) {
    assertThrows(() => plan("board.vote.start", { dots }), InputError, "", String(dots));
  }
});

Deno.test("vote commands: scope and block ids must be ids, kinds must be known and unrepeated", () => {
  const badIds = ["", "a b", "a\n", "<img>", "x".repeat(65), "‮a", "s１"];
  for (const id of badIds) {
    assertThrows(() => plan("board.vote.start", { scope: id }), InputError, "", id);
    assertThrows(() => plan("board.vote.place", { id }), InputError, "", id);
    assertThrows(() => plan("board.vote.take", { id }), InputError, "", id);
  }
  const badKinds: unknown[] = [["video"], ["sticky", "sticky"], "sticky", [1], [null], [
    "__proto__",
  ]];
  for (const kinds of badKinds) {
    assertThrows(() => plan("board.vote.start", { kinds }), InputError, "", JSON.stringify(kinds));
  }
  for (const key of ["id", "scope", "dots", "kinds", "extra"]) {
    assertThrows(() => plan("board.vote.end", { [key]: "x" }), InputError, "", key);
  }
});

Deno.test("vote commands: prototype names read as ids and leave Object.prototype alone", () => {
  for (const word of PROTOTYPE_WORDS) {
    const planned = plan("board.vote.place", { id: word });
    assertEquals(planned.vote, { action: "place", block: word });
  }
  assertEquals(Reflect.get({}, "constructor"), Object);
});
