/**
 * @module
 * The words offered while a Solve note is typed are held back (ADR-0421): the plugin feature table
 * holds `solve.suggestions` until a later release, owning no command; while it is held the note's
 * editor is handed no list, so no list appears, no key is bound and `solve.suggest` is never asked,
 * and typing is plain text editing. The developer switch opens it again. Hostile: a feature id
 * spelled with look-alike characters or a prototype name opens nothing.
 */
import { assert, assertEquals, assertFalse, assertNotEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { featureOf, featureOfCommand, PluginHost } from "@notorious/plugins";
import { type BoardCall, BridgeError } from "@notorious/app/plugin";
import { solveNoteEditor, SUGGESTIONS_FEATURE } from "../src/noteEditing.ts";

/**
 * A shipped app's host with every plugin on, and a development run's with the switch open.
 */
const SHIPPED = new PluginHost({ everyPluginOn: true });
const OPEN = new PluginHost({ everyPluginOn: true, openUnreleased: true });

/**
 * A board call that notes each method asked and answers nothing it reads.
 */
function notingCall(): { call: BoardCall; methods: string[] } {
  const methods: string[] = [];
  const call: BoardCall = {
    board: "b1",
    call: (method) => {
      methods.push(method);
      return Promise.reject(new BridgeError(`${method} is not answered here`));
    },
  };
  return { call, methods };
}

Deno.test("held suggestions: the table holds solve.suggestions until later, owning no command", () => {
  const feature = featureOf(SUGGESTIONS_FEATURE);
  assert(feature !== undefined);
  assertEquals(feature.plugin, "solve");
  assertEquals(feature.returnsIn, "later");
  assertEquals(feature.release, "unreleased");
  assertEquals(feature.commands, []);
  assertEquals(feature.choices, []);
  // The page's call to the core is no command, so nothing an agent sees goes with it.
  assertEquals(featureOfCommand("solve.suggest"), undefined);
});

Deno.test("held suggestions: a shipped app holds them, and the developer switch opens them", () => {
  assertFalse(SHIPPED.isFeatureOn(SUGGESTIONS_FEATURE));
  assert(OPEN.isFeatureOn(SUGGESTIONS_FEATURE));
  // Hostile: a look-alike spelling, an oversized id or a prototype name is no feature and is off.
  for (
    const id of [
      `solve.suggesti${String.fromCharCode(0x043e)}ns`,
      "solve.Suggestions",
      `solve.${"s".repeat(200)}`,
    ]
  ) {
    assertFalse(OPEN.isFeatureOn(id), id);
  }
  for (const word of PROTOTYPE_WORDS) assertFalse(OPEN.isFeatureOn(word), word);
});

Deno.test("held suggestions: the note's editor gets no list and asks nothing while typing", async () => {
  const { call, methods } = notingCall();
  const editor = solveNoteEditor((id) => SHIPPED.isFeatureOn(id));
  const session = editor.open({ note: "n1", text: "fl", results: [], call });
  // No extension at all: no list under the caret, no Tab, Enter or arrow taken from the text.
  assertEquals(session.extension, []);
  for (const text of ["fl", "flo", "floor(", "x = 4 kg", ""]) session.update(text, []);
  await Promise.resolve();
  assertFalse(methods.includes("solve.suggest"), "solve.suggest is never asked");
});

Deno.test("held suggestions: opened by the developer switch, the editor is handed its list again", () => {
  const { call } = notingCall();
  const editor = solveNoteEditor((id) => OPEN.isFeatureOn(id));
  const session = editor.open({ note: "n1", text: "fl", results: [], call });
  assertNotEquals(session.extension, []);
});

Deno.test("held suggestions: with no way to reach the core nothing is offered, held or open", () => {
  for (const host of [SHIPPED, OPEN]) {
    const editor = solveNoteEditor((id) => host.isFeatureOn(id));
    assertEquals(editor.open({ note: "n1", text: "", results: [], call: null }).extension, []);
  }
});
