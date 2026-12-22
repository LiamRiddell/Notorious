/**
 * @module
 * What the timers plugin hands the page (ADR-0364): its commands, a handler for each, the part of
 * each open board, the card and the board menu's Timer row, which opens the setup. Composing the page with it leaves nothing out, and composing again changes nothing.
 * Hostile: a row value that is no row's, prototype names included, makes no call.
 */
import "#every-plugin-model";
import "#plugin-words";
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { composePage } from "@notorious/app/page";
import { TIMERS_COMMANDS, TIMERS_PAGE } from "../module.ts";
import { TIMER_MENU } from "../src/timerMenu.ts";
import { PluginHost, pluginOfCommand, PLUGINS } from "@notorious/plugins";
import { TimerBoardPart } from "../src/timerBoardPart.ts";

Deno.test("the timers plugin hands the page its commands, handlers, board part, card and menu", () => {
  assertEquals(TIMERS_PAGE.plugin, "timers");
  assert(TIMERS_PAGE.commands === TIMERS_COMMANDS, "the same commands the core takes");
  assertEquals(
    Object.keys(TIMERS_PAGE.handlers ?? {}),
    TIMERS_COMMANDS.commands.map((command) => command.name),
  );
  assertEquals(TIMERS_PAGE.boardViews?.length, 1);
  assertEquals(TIMERS_PAGE.viewMenu, [TIMER_MENU]);
  const part = TIMERS_PAGE.boardPart?.({
    now: () => 0,
    send: () => {},
    self: () => ({ session: "s1", name: "Sam" }),
    board: () => "01JB8Q00000000000000000BRD",
    blocks: () => [],
    selection: () => [],
    say: () => {},
    call: () => new Promise<never>(() => {}),
    // The camera and the pointer a follower reads (ADR-0373), which this part never does.
    camera: () => null,
    viewport: () => ({ width: 0, height: 0 }),
    glide: () => {},
    blockRect: () => undefined,
    pointer: () => null,
    menuPoint: () => null,
    toWindow: (at) => at,
    busy: () => false,
    allowsBringing: () => true,
    redrawCursors: () => {},
  });
  assert(part instanceof TimerBoardPart);
  part.close();
});

Deno.test("the View menu's Timer is one row that opens the setup, with its key", () => {
  const item = TIMER_MENU.item();
  assert(typeof item !== "string");
  assertEquals(item.value, "view.timer");
  assertEquals(item.label, "Timer");
  assertEquals(item.items, undefined);
  assertEquals(item.kbd, "Ctrl Alt T");
  assertEquals(TIMER_MENU.calls.get("view.timer"), { command: "app.timer.setup", input: {} });
  // The lengths the submenu once listed start nothing from the menu now.
  for (const value of [...PROTOTYPE_WORDS, "view.timer.2", "view.timer.5", "", "view.timer "]) {
    assertEquals(TIMER_MENU.calls.get(value), undefined, value);
  }
});

Deno.test("composing the page with the timers plugin leaves nothing out, and twice changes nothing", () => {
  assertEquals(composePage([TIMERS_PAGE]), { handlers: [], repeated: [], kinds: [] });
  assertEquals(composePage([TIMERS_PAGE]), { handlers: [], repeated: ["timers"], kinds: [] });
});

Deno.test("the timers plugin needs presence: with presence off no timer row, command or shortcut shows", () => {
  const timers = PLUGINS.find((plugin) => plugin.id === "timers");
  assertEquals(timers?.dependsOn, ["presence"]);
  const on = new PluginHost();
  assert(on.isEnabled("timers"));
  const off = new PluginHost({ stored: new Map([["presence", false]]) });
  assert(!off.isEnabled("presence"));
  assert(!off.isEnabled("timers"), "timers are off while presence is");
  // Every command the row and the key call belongs to the plugin, so they go with it.
  const names = [...TIMER_MENU.calls.values()].map((call) => call.command);
  assertEquals(names, ["app.timer.setup"]);
  for (const command of TIMERS_COMMANDS.commands) {
    assertEquals(pluginOfCommand(command.name), "timers", command.name);
    assert(!off.isEnabled(pluginOfCommand(command.name) ?? "timers"), command.name);
  }
  // Presence back on, the timers come back with it.
  off.set("presence", true);
  assert(off.isEnabled("timers"));
});
