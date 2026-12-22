/**
 * @module
 * The timers plugin's commands (#993, ADR-0240), as the plugin hands them in (ADR-0364): five view
 * commands under the plugin's own prefix, each a palette row and a tool name, with `app.timer.start`
 * taking whole minutes from 1 to 360 and the rest taking nothing. Hostile: minutes outside the
 * range, not whole, not numbers, unknown fields and prototype names are refused by name.
 */
import "#every-plugin-model";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, VALUE_EDGES } from "#test-kit";
import { createRegistry, InputError, toolName } from "@notorious/commands";
import { pluginOfCommand } from "@notorious/plugins";
import {
  DEFAULT_TIMER_MINUTES,
  MAX_TIMER_MINUTES,
  MAX_TIMER_SECONDS,
  MIN_TIMER_SECONDS,
  TIMER_COMMANDS,
  TIMER_START_INPUT,
  timerLengthRefusal,
  timerLengthSeconds,
  TIMERS_COMMANDS,
} from "../commands.ts";

const NAMES = [
  "app.timer.start",
  "app.timer.setup",
  "app.timer.read",
  "app.timer.pause",
  "app.timer.resume",
  "app.timer.add_minute",
  "app.timer.stop",
];

/**
 * The input schema of one of the timer commands.
 */
function inputOf(name: string) {
  const command = TIMER_COMMANDS.find((one) => one.name === name);
  assert(command !== undefined, name);
  return command.input;
}

Deno.test("the timers plugin hands in its seven view commands, each its own", () => {
  assertEquals(TIMERS_COMMANDS.plugin, "timers");
  assertEquals(TIMERS_COMMANDS.commands.map((command) => command.name), NAMES);
  for (const command of TIMER_COMMANDS) {
    assertEquals(command.kind, "view", command.name);
    assertEquals(pluginOfCommand(command.name), "timers", command.name);
    assert(command.title.length > 0 && command.description.length > 0, command.name);
  }
  const registry = createRegistry([TIMERS_COMMANDS]);
  for (const name of NAMES) assert(registry.fromTool(toolName(name)) !== undefined, name);
  assertEquals(DEFAULT_TIMER_MINUTES, 5);
  assertEquals(MAX_TIMER_MINUTES, 360);
});

Deno.test("app.timer.start takes whole minutes from 0 to 360 and seconds from 0 to 59, or none", () => {
  assertEquals(TIMER_START_INPUT.read({}, "input"), {});
  assertEquals(TIMER_START_INPUT.read({ minutes: 1 }, "input"), { minutes: 1 });
  assertEquals(TIMER_START_INPUT.read({ minutes: 360 }, "input"), { minutes: 360 });
  assertEquals(TIMER_START_INPUT.read({ minutes: 1, seconds: 30 }, "input"), {
    minutes: 1,
    seconds: 30,
  });
  assertEquals(TIMER_START_INPUT.read({ seconds: 59 }, "input"), { seconds: 59 });
  assertEquals(TIMER_START_INPUT.read({ minutes: 0, seconds: 10 }, "input"), {
    minutes: 0,
    seconds: 10,
  });
  for (const seconds of [-1, 60, 0.5, Number.NaN, Number.POSITIVE_INFINITY, "30", null, [30]]) {
    assertThrows(() => TIMER_START_INPUT.read({ seconds }, "input"), InputError, "seconds");
  }
  const refused = [-1, 361, 1.5, Number.NaN, Number.POSITIVE_INFINITY, "5", null, [5]];
  for (const minutes of refused) {
    assertThrows(() => TIMER_START_INPUT.read({ minutes }, "input"), InputError, "minutes");
  }
  assertThrows(() => TIMER_START_INPUT.read({ hours: 1 }, "input"), InputError);
});

Deno.test("a timer length runs from 10 seconds to 6 hours, and is refused by name outside it", () => {
  assertEquals(timerLengthSeconds(undefined, undefined), 300);
  assertEquals(timerLengthSeconds(undefined, 45), 45);
  assertEquals(timerLengthSeconds(1, 30), 90);
  assertEquals(timerLengthSeconds(360, 0), 21_600);
  assertEquals(timerLengthRefusal(10), null);
  assertEquals(timerLengthRefusal(21_600), null);
  assertEquals(timerLengthRefusal(5), "short");
  assertEquals(timerLengthRefusal(0), "short");
  assertEquals(timerLengthRefusal(21_601), "long");
  assertEquals(timerLengthRefusal(timerLengthSeconds(360, 1)), "long");
  for (const total of [Number.NaN, Number.NEGATIVE_INFINITY, -5, Number.POSITIVE_INFINITY]) {
    assertEquals(timerLengthRefusal(total), "short", String(total));
  }
  assertEquals(MIN_TIMER_SECONDS, 10);
  assertEquals(MAX_TIMER_SECONDS, 21_600);
});

Deno.test("app.timer.setup is Ctrl+Alt+T on the board and app.timer.read changes nothing", () => {
  const registry = createRegistry([TIMERS_COMMANDS]);
  assertEquals(registry.get("app.timer.setup")?.keys, [{ keys: "Ctrl+Alt+T", when: "board" }]);
  assertEquals(registry.get("app.timer.read")?.effect, "read");
  assertEquals(registry.get("app.timer.start")?.effect, "write");
  assertEquals(inputOf("app.timer.read").read({}, "input"), {});
  assertThrows(() => inputOf("app.timer.read").read({ minutes: 1 }, "input"), InputError);
});

Deno.test("hostile: the commands that take nothing refuse anything, and prototype names change nothing", async () => {
  for (const name of NAMES.filter((one) => one !== "app.timer.start")) {
    assertEquals(inputOf(name).read({}, "input"), {});
    assertThrows(() => inputOf(name).read({ minutes: 1 }, "input"), InputError, "minutes");
  }
  // Every value that is not an object, and every list, is no input at all.
  for (const value of VALUE_EDGES) {
    if (value === undefined || (typeof value === "object" && !Array.isArray(value))) continue;
    if (typeof value === "function") continue;
    assertThrows(() => inputOf("app.timer.start").read(value, "input"), InputError);
  }
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      assertThrows(() => TIMER_START_INPUT.read({ minutes: word }, "input"), InputError);
      assertThrows(() => TIMER_START_INPUT.read(JSON.parse(`{"${word}":1}`), "input"), InputError);
    }
  });
});
