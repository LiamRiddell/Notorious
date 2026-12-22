/**
 * @module
 * What the presence plugin hands the page and the core (ADR-0364, ADR-0373): its ten view
 * commands, each the presence plugin's own and each with a handler, their keys, the part of each
 * open board, its views and its people menu rows. Composing the page with it leaves nothing out,
 * and composing again changes nothing. Hostile: the commands' inputs refuse prototype names.
 */
import "#every-plugin-model";
import "#plugin-words";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { composePage } from "@notorious/app/page";
import { createRegistry, InputError } from "@notorious/commands";
import { pluginOfCommand } from "@notorious/plugins";
import { PRESENCE_COMMANDS, PRESENCE_PAGE } from "../module.ts";
import { FLOAT_EMOJI_INPUT, PRESENCE_VIEW_COMMANDS, SUMMON_INPUT } from "../commands.ts";
import { PresenceBoardPart } from "../src/presenceBoardPart.ts";
import { PRESENCE_PEOPLE } from "../src/presencePeople.ts";
import { standInBoard } from "./presenceHost.ts";

Deno.test("the presence plugin hands the page its commands, handlers, part, views and people rows", () => {
  assertEquals(PRESENCE_PAGE.plugin, "presence");
  assert(PRESENCE_PAGE.commands === PRESENCE_COMMANDS, "the same commands the core takes");
  const names = PRESENCE_COMMANDS.commands.map((command) => command.name);
  assertEquals(names.length, 10);
  assertEquals(Object.keys(PRESENCE_PAGE.handlers ?? {}).sort(), [...names].sort());
  for (const name of names) assertEquals(pluginOfCommand(name), "presence", name);
  assertEquals(PRESENCE_PAGE.boardViews?.length, 7);
  assertEquals(PRESENCE_PAGE.peopleMenu, [PRESENCE_PEOPLE]);
  const part = PRESENCE_PAGE.boardPart?.(standInBoard().host);
  assert(part instanceof PresenceBoardPart);
  part.close();
});

Deno.test("the presence commands join a registry with their keys, and none is the core's", () => {
  const registry = createRegistry([PRESENCE_COMMANDS]);
  for (const command of PRESENCE_VIEW_COMMANDS) {
    assert(registry.get(command.name) === command, command.name);
  }
  const keys = (name: string) =>
    PRESENCE_VIEW_COMMANDS.find((command) => command.name === name)?.keys?.map((key) => key.keys);
  assertEquals(keys("app.view.say"), ["/"]);
  assertEquals(keys("app.view.emoji_picker"), ["Shift+E"]);
  assertEquals(keys("app.view.float_emoji"), ["1", "2", "3", "4", "5", "6", "7", "8"]);
  assertEquals(createRegistry().get("app.view.follow"), undefined, "the core has none of them");
});

Deno.test("the presence commands' inputs refuse what they do not take", () => {
  for (const word of PROTOTYPE_WORDS) {
    assertThrows(() => FLOAT_EMOJI_INPUT.read({ emoji: word }, "input"), InputError, "", word);
  }
  assertThrows(() => SUMMON_INPUT.read({ sessions: Array(101).fill("s2") }, "input"), InputError);
  assertEquals(SUMMON_INPUT.read({}, "input").sessions, undefined);
});

Deno.test("composing the page with the presence plugin leaves nothing out, and twice changes nothing", () => {
  assertEquals(composePage([PRESENCE_PAGE]), { handlers: [], repeated: [], kinds: [] });
  assertEquals(composePage([PRESENCE_PAGE]), { handlers: [], repeated: ["presence"], kinds: [] });
});
