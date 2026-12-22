/**
 * @module
 * What the sub boards plugin hands the page (ADR-0364, ADR-0395): its command, the same the core
 * takes, and the handler of New sub board, which asks the board link's own action for a board and
 * its card where asked, or in the middle of the view. Composing the page with it refuses nothing,
 * and composing again changes nothing. Hostile: a place that is no finite point, a prototype word or
 * a stray field reaches no board.
 */
import "#every-plugin-model";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { composePage } from "@notorious/app/page";
import type { PluginPort } from "@notorious/app/plugin";
import { SUB_BOARDS_COMMANDS, SUB_BOARDS_PAGE } from "../module.ts";
import { pluginPortStandIn } from "#plugin-port";

/**
 * Edits to the selection that change nothing, for a port whose handler edits no selection.
 */
const NO_SELECTION_EDITS: PluginPort["selectionEdits"] = {
  unlocked: () => ({ free: [], locked: 0 }),
  changeable: () => [],
  write: () => Promise.resolve(null),
  lockedHint: () => "",
};

/**
 * A port that records each place a new sub board is asked for.
 */
function recordingPort(): { readonly port: PluginPort; readonly asked: unknown[] } {
  const asked: unknown[] = [];
  // Every member but `links` does nothing: New sub board reaches only the board link's action.
  const port: PluginPort = pluginPortStandIn({
    selectionEdits: NO_SELECTION_EDITS,
    links: {
      newSubBoard: (at) => {
        asked.push(at);
        return Promise.resolve();
      },
    },
  });
  return { port, asked };
}

/**
 * The plugin's one handler.
 */
function handler() {
  const found = SUB_BOARDS_PAGE.handlers?.["app.board.new_sub_board"];
  assert(found !== undefined);
  return found;
}

Deno.test("the plugin hands the page its command and the handler of New sub board", () => {
  assertEquals(SUB_BOARDS_PAGE.plugin, "subBoards");
  assert(SUB_BOARDS_PAGE.commands === SUB_BOARDS_COMMANDS, "the same commands the core takes");
  assertEquals(Object.keys(SUB_BOARDS_PAGE.handlers ?? {}), ["app.board.new_sub_board"]);
  assertEquals(SUB_BOARDS_PAGE.boardPart, undefined, "nothing kept for each board");
  assertEquals(SUB_BOARDS_PAGE.blockKinds, undefined, "no block kind: a card is a board link");
  assertEquals(SUB_BOARDS_PAGE.model, undefined, "no model part: links are the core's");
});

Deno.test("New sub board asks for a board and its card where asked, or in the middle of the view", () => {
  const { port, asked } = recordingPort();
  handler().run({}, port);
  handler().run({ at: { x: 5, y: 6 } }, port);
  handler().run({ at: { x: -1e6, y: 0.5 } }, port);
  assertEquals(asked, [null, { x: 5, y: 6 }, { x: -1e6, y: 0.5 }]);
  assertEquals(handler().available, undefined, "always available, as before");
});

Deno.test("hostile: a bad place, a prototype word or a stray field reaches no board", () => {
  const { port, asked } = recordingPort();
  for (
    const bad of [
      null,
      { at: { x: Number.NaN, y: 0 } },
      { at: { x: 1 } },
      { at: { x: 1, y: 2 }, extra: true },
      ...PROTOTYPE_WORDS.map((word) => JSON.parse(`{"${word}": {"x": 1, "y": 2}}`)),
    ]
  ) {
    assertThrows(() => handler().run(bad, port), Error, undefined, JSON.stringify(bad));
  }
  assertEquals(asked, [], "nothing refused reached the board");
});

Deno.test("composing the page with the plugin refuses nothing, and composing again changes nothing", () => {
  const first = composePage([SUB_BOARDS_PAGE]);
  assertEquals(first.handlers, []);
  assertEquals(first.kinds, []);
  const again = composePage([SUB_BOARDS_PAGE]);
  assertEquals(again.repeated, ["subBoards"]);
});
