/**
 * The key map (#156): built from every key the registered commands and the rail's slots declare;
 * a key means one thing per scope; the scope decides between a key's meanings; no binding takes
 * Ctrl+Alt or a key the webview keeps; and the map holds the settled letters.
 */
import "#sticky-page";
import "./frameStandIns.ts";
import "./strokeStandIn.ts";
import { assert, assertEquals, assertThrows } from "@std/assert";
import {
  chordId,
  createRegistry,
  CTRL_ALT_KEYS,
  KeyBindingError,
  type NamedBinding,
  parseChord,
  scopesOf,
} from "@notorious/commands";
import { APP_KEY_MAP, railNumberBindings } from "../src/keyboard/appKeys.ts";
import { KeyMap } from "../src/keyboard/keyMap.ts";
import { type KeyContext, resolveKey } from "../src/keyboard/resolveKey.ts";
import { RESERVED_WEBVIEW_KEYS, WEBVIEW_KEYS } from "../src/keyboard/webviewKeys.ts";
import { RAIL_SLOTS, slotBindings } from "../src/toolSlots.ts";
import { keyBoard, keyPress } from "./keyboardHelpers.ts";

/**
 * A context in `scope` where every command can run.
 */
const inScope = (scope: KeyContext["scope"]): KeyContext => ({
  scope,
  busy: false,
  singleKeys: true,
  canTypeInto: () => false,
  available: () => true,
});

/**
 * The command a press resolves to in a scope of `map`, or undefined.
 */
function commandFor(map: KeyMap, scope: KeyContext["scope"], key: string, modifiers = {}) {
  const action = resolveKey(keyPress(key, modifiers), map, inScope(scope));
  return action?.kind === "command" ? action.command : undefined;
}

Deno.test("key map: the scope decides between a key's meanings", () => {
  // The research's context rules, on commands still to come (#64, #210, #104 and the command
  // bar), so the resolver is held to them before they land.
  const map = new KeyMap([
    { command: "board.edit.commit", binding: { keys: "Ctrl+Enter", when: "editing" } },
    { command: "app.toolbar.focus", binding: { keys: "Ctrl+Enter", when: "selection" } },
    { command: "board.text.link", binding: { keys: "Ctrl+K", when: "editing" } },
    { command: "app.command_bar.open", binding: { keys: "Ctrl+K", when: "board" } },
    { command: "app.selection.duplicate", binding: { keys: "Alt+ArrowRight", when: "selection" } },
    { command: "app.frame.next", binding: { keys: "Alt+ArrowRight", when: "canvas" } },
    { command: "app.selection.frame", binding: { keys: "F", when: "selection" } },
    { command: "app.tool.set", binding: { keys: "F", when: "canvas", input: { tool: "frame" } } },
  ]);
  const enter = { ctrlKey: true };
  assertEquals(commandFor(map, "editing", "Enter", enter), "board.edit.commit");
  assertEquals(commandFor(map, "selection", "Enter", enter), "app.toolbar.focus");
  assertEquals(commandFor(map, "canvas", "Enter", enter), undefined);
  assertEquals(commandFor(map, "editing", "k", enter), "board.text.link");
  assertEquals(commandFor(map, "selection", "k", enter), "app.command_bar.open");
  assertEquals(commandFor(map, "canvas", "k", enter), "app.command_bar.open");
  assertEquals(
    commandFor(map, "selection", "ArrowRight", { altKey: true }),
    "app.selection.duplicate",
  );
  assertEquals(commandFor(map, "canvas", "ArrowRight", { altKey: true }), "app.frame.next");
  assertEquals(commandFor(map, "selection", "f"), "app.selection.frame");
  assertEquals(commandFor(map, "canvas", "f"), "app.tool.set");
  assertEquals(commandFor(map, "editing", "f"), undefined, "F types while editing");
});

Deno.test("key map: a clash, Ctrl+Alt, an unknown command or a webview key is refused", () => {
  const clash: NamedBinding[] = [
    { command: "app.view.fit", binding: { keys: "G", when: "board" } },
    { command: "app.view.grid", binding: { keys: "G", when: "canvas" } },
  ];
  assertThrows(() => new KeyMap(clash), KeyBindingError, "G in canvas");
  const registry = createRegistry();
  const refused: NamedBinding[][] = [
    [{ command: "app.view.fit", binding: { keys: "Ctrl+Alt+F", when: "board" } }],
    [{ command: "app.view.fit", binding: { keys: "Alt+Ctrl+8", when: "board" } }],
    [{ command: "app.nothing", binding: { keys: "F9", when: "board" } }],
    [{ command: "__proto__", binding: { keys: "F9", when: "board" } }],
    [{ command: "app.view.zoom_to", binding: { keys: "F9", when: "board", input: { zoom: 9 } } }],
    [{ command: "app.view.fit", binding: { keys: "F12", when: "board" } }],
    [{ command: "app.view.fit", binding: { keys: "Ctrl+Shift+I", when: "board" } }],
    [{ command: "app.view.fit", binding: { keys: "Alt+F4", when: "board" } }],
  ];
  for (const bindings of refused) {
    assertThrows(
      () => KeyMap.from(registry, bindings),
      KeyBindingError,
      undefined,
      bindings[0]?.binding.keys,
    );
  }
  // A kind's tool key on a key a command already has is refused when the map is built.
  const takenByGrid = [{
    command: "app.tool.set",
    binding: { keys: "G", when: "board" as const, input: { tool: "note" } },
  }];
  assertThrows(() => KeyMap.from(registry, takenByGrid), KeyBindingError, "G in");
});

Deno.test("key map: every key a command or a slot declares is in the dispatcher's map", () => {
  const registry = createRegistry();
  // The rail's number keys take every digit no command holds (fiveStars 02).
  const declared = [
    ...registry.bindings(),
    ...slotBindings(RAIL_SLOTS),
    ...railNumberBindings(registry),
  ];
  for (const { command, binding } of declared) {
    const chord = chordId(parseChord(binding.keys));
    for (const scope of scopesOf(binding.when)) {
      const bound = APP_KEY_MAP.find(scope, chord);
      assertEquals(bound?.command, command, `${chord} in ${scope}`);
      assertEquals(bound?.input, binding.input ?? {}, `${chord} in ${scope}`);
    }
  }
  assertEquals(APP_KEY_MAP.all().length, declared.length);
  assertEquals(APP_KEY_MAP.find("canvas", "__proto__"), undefined);
  // Called as plain JavaScript would call it, with a chord that is not text.
  assertEquals(Reflect.apply(APP_KEY_MAP.find, APP_KEY_MAP, ["canvas", 7]), undefined);
});

Deno.test("key map: no key but the ones read by their place takes Ctrl+Alt; webview keys everywhere", () => {
  for (const bound of APP_KEY_MAP.all()) {
    const id = chordId(bound.chord);
    // The keys of CTRL_ALT_KEYS are read by the key's place, never with AltGr (ADR-0183, ADR-0467).
    const style = !bound.chord.shift && CTRL_ALT_KEYS.has(bound.chord.key);
    assert(!(bound.chord.primary && bound.chord.alt) || style, `${bound.command} on ${id}`);
    assert(!RESERVED_WEBVIEW_KEYS.has(id), `${bound.command} takes ${id}`);
    if (!WEBVIEW_KEYS.has(id)) continue;
    // Bound in one scope and not another, the webview would act in the other one (page zoom
    // while a note is edited).
    for (const scope of ["editing", "selection", "canvas"] as const) {
      assert(APP_KEY_MAP.find(scope, id) !== undefined, `${id} is the webview's in ${scope}`);
    }
  }
});

Deno.test("key map: the settled letters and the keys the chrome shows", () => {
  const tool = (key: string, scope: "selection" | "canvas"): unknown => {
    const bound = APP_KEY_MAP.find(scope, key);
    return bound === undefined ? undefined : Reflect.get(Object(bound.input), "tool");
  };
  const letters = ["V", "H", "D", "N", "T", "S", "R", "O", "L", "F"].map((key) =>
    tool(key, "canvas")
  );
  assertEquals(letters, [
    "select",
    "hand",
    "note",
    "sticky",
    "textBlock",
    // S, R and O pick the shape tool on a page composed with the shapes plugin (shapeRail.test.ts).
    undefined,
    undefined,
    undefined,
    "connect",
    "frame",
  ]);
  assertEquals(tool("F", "selection"), undefined, "F frames a selection (#74)");
  // P picks the pen (#167).
  assertEquals(tool("P", "canvas"), "stroke");
  // E picks the eraser (#201).
  assertEquals(tool("E", "canvas"), "erase");
  // C picks the comment tool (#208); B means something only in the rail.
  assertEquals(tool("C", "canvas"), "comment");
  assertEquals(APP_KEY_MAP.find("canvas", "B"), undefined, "B waits for its tool");
  // Q locks the tool in use (#175).
  assertEquals(APP_KEY_MAP.find("canvas", "Q")?.command, "app.tool.lock");
  assertEquals(APP_KEY_MAP.label("board.history.undo"), "Ctrl Z");
  assertEquals(APP_KEY_MAP.label("board.history.redo"), "Ctrl Shift Z");
  assertEquals(APP_KEY_MAP.label("board.history.undo", undefined, "macos"), "⌘ Z");
  assertEquals(APP_KEY_MAP.label("app.view.zoom_in"), "Ctrl +");
  assertEquals(APP_KEY_MAP.label("app.view.zoom_to", { zoom: 1 }), "Ctrl 0");
  assertEquals(APP_KEY_MAP.label("app.tool.set", { tool: "sticky" }), "N");
  assertEquals(APP_KEY_MAP.label("app.tool.set", { tool: "nothing" }), undefined);
  assertEquals(APP_KEY_MAP.label("app.nothing"), undefined);
});

Deno.test("key map: L draws a Line on the board, and does nothing while typing or dragging (#73)", () => {
  const board = keyBoard({ selection: [] });
  assertEquals(board.press("l", { code: "KeyL" }), "handled");
  // L arms the line tool with the Line preset, straight with no heads, as the reference
  // whiteboard's L (parity_15).
  assertEquals(board.log, ["tool connect line"]);
  const typing = keyBoard({ selection: ["n1"], editing: true });
  assertEquals(typing.press("l", { code: "KeyL" }), "ignored");
  const dragging = keyBoard({ selection: [], busy: true });
  assertEquals(dragging.press("l", { code: "KeyL" }), "ignored");
  assertEquals([...typing.log, ...dragging.log], []);
});
