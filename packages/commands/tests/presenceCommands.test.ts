/**
 * @module
 * The commands an agent uses to bring people to its view (#184, ADR-0227): the plan each one
 * returns, the input it reads, and the inputs it refuses.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import { MAX_BROUGHT } from "@notorious/protocol";
import {
  boardSelectionSource,
  BRING_AGAIN_MS,
  createRegistry,
  InputError,
  PRESENCE_SUMMON_INPUT,
} from "../module.ts";

const REGISTRY = createRegistry();

/**
 * Plans one presence command for an agent that has `current` selected.
 */
function plan(name: string, raw: unknown, current: readonly string[] = ["n1"]) {
  const command = REGISTRY.selection(name);
  assert(command !== undefined, name);
  const input = command.input.read(raw, "input");
  return command.select(input, boardSelectionSource(Board.create()), current);
}

Deno.test("presence commands: summon asks for everyone, or the sessions named, and keeps the selection", () => {
  assertEquals(plan("board.presence.summon", {}), {
    selection: ["n1"],
    dropped: [],
    note: null,
    bring: { release: false, sessions: null },
  });
  assertEquals(plan("board.presence.summon", { sessions: ["s1", "s22"] }).bring, {
    release: false,
    sessions: ["s1", "s22"],
  });
  assertEquals(plan("board.presence.release", {}).bring, { release: true, sessions: null });
  assertEquals(plan("board.presence.release", {}).selection, ["n1"]);
});

Deno.test("presence commands: summon is the one that reaches people's screens", () => {
  const summon = REGISTRY.selection("board.presence.summon");
  assertEquals(summon?.bringsPeople, true);
  assertEquals(summon?.effect, "read");
  assertEquals(REGISTRY.selection("board.presence.release")?.bringsPeople, undefined);
  assertEquals(BRING_AGAIN_MS, 30_000);
});

Deno.test("presence commands: hostile sessions, repeats and floods are refused by name", () => {
  const refused: unknown[] = [
    { sessions: "s1" },
    { sessions: [1] },
    { sessions: ["s"] },
    { sessions: ["s1", "s1"] },
    { sessions: ["s1234567890123456"] },
    { sessions: [" s1"] },
    { sessions: ["s1\n"] },
    { sessions: ["s１"] },
    { sessions: ["‮s1"] },
    { sessions: ["<script>"] },
    { sessions: Array.from({ length: MAX_BROUGHT + 1 }, (_, at) => `s${at}`) },
    ...[...PROTOTYPE_WORDS].map((word) => ({ sessions: [word] })),
  ];
  for (const raw of refused) {
    assertThrows(() => PRESENCE_SUMMON_INPUT.read(raw, "input"), InputError, "", String(raw));
  }
  // The most that may be named is accepted; Object.prototype is untouched.
  const most = Array.from({ length: MAX_BROUGHT }, (_, at) => `s${at}`);
  assertEquals(PRESENCE_SUMMON_INPUT.read({ sessions: most }, "input").sessions, most);
  assertEquals(Reflect.get({}, "constructor"), Object);
});
