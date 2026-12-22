import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS, TEXT_EDGES, VALUE_EDGES } from "#test-kit";
import {
  chordId,
  chordLabel,
  type Command,
  CommandRegistry,
  createRegistry,
  CTRL_ALT_KEYS,
  KEY_SCOPES,
  KeyBindingError,
  keyConflicts,
  MAX_COMMAND_KEYS,
  NAMED_KEYS,
  number,
  object,
  optional,
  parseChord,
  scopesOf,
  singleCharacter,
  VIEW_COMMANDS,
} from "../module.ts";

/**
 * A view command named `name` with the keys given and an optional whole-number input `n`.
 */
const withKeys = (name: string, keys: Command["keys"]): Command => ({
  kind: "view",
  name,
  title: "T",
  description: "D",
  effect: "write",
  input: object({ n: optional(number({ min: 0, max: 9 })) }),
  ...(keys === undefined ? {} : { keys }),
});

Deno.test("key bindings: chords read as on Windows, one key and each modifier at most once", () => {
  assertEquals(parseChord("Ctrl+Shift+Z"), { primary: true, alt: false, shift: true, key: "Z" });
  assertEquals(parseChord("Shift+1"), { primary: false, alt: false, shift: true, key: "1" });
  assertEquals(parseChord("V"), { primary: false, alt: false, shift: false, key: "V" });
  assertEquals(parseChord("Alt+2").alt, true);
  assertEquals(parseChord("Ctrl++"), { primary: true, alt: false, shift: false, key: "+" });
  assertEquals(parseChord("+").key, "+");
  assertEquals(parseChord("Ctrl+=").key, "=");
  assertEquals(parseChord("Shift+F10").key, "F10");
  assertEquals(parseChord("F24").key, "F24");
  assertEquals(parseChord("ContextMenu").key, "ContextMenu");
  // The order of the modifiers as written does not matter; the id always has one order.
  assertEquals(chordId(parseChord("Shift+Ctrl+Z")), "Ctrl+Shift+Z");
  assertEquals(chordId(parseChord("Ctrl++")), "Ctrl++");
  assertEquals(chordId(parseChord("Shift+ArrowLeft")), "Shift+ArrowLeft");
});

Deno.test("key bindings: Ctrl with Alt, Shift on a symbol and unknown words are refused", () => {
  // AltGr, Shift on symbols, modifiers the board never uses, and words that are not keys.
  const refused = [
    "Ctrl+Alt+K",
    "Alt+Ctrl+K",
    "Ctrl+Alt+Shift+T",
    "Shift+=",
    "Shift++",
    "Ctrl+Shift+-",
    "Meta+K",
    "Cmd+K",
    "Win+K",
    "AltGraph+Q",
    "Ctrl+Ctrl+K",
    "Shift+Shift+1",
    "v",
    "В",
    "Ctrl+",
    "Ctrl+K+L",
    "F25",
    "F0",
    "Space",
    " ",
    "Escape ",
    "escape",
    "Ctrl+Escape".repeat(4),
  ];
  for (const text of refused) {
    assertThrows(() => parseChord(text), KeyBindingError, undefined, JSON.stringify(text));
  }
  for (const value of [...VALUE_EDGES, ...TEXT_EDGES, ...PROTOTYPE_WORDS]) {
    if (typeof value === "string" && /^[A-Z0-9]$/.test(value)) continue;
    assertThrows(() => parseChord(value), KeyBindingError, undefined, typeof value);
  }
});

Deno.test("key bindings: a chord's label in the kit's words on Windows and symbols on macOS", () => {
  assertEquals(chordLabel(parseChord("Ctrl+Shift+Z")), "Ctrl Shift Z");
  assertEquals(chordLabel(parseChord("Ctrl+Shift+Z"), "macos"), "⌘ ⇧ Z");
  assertEquals(chordLabel(parseChord("Alt+1"), "macos"), "⌥ 1");
  assertEquals(chordLabel(parseChord("Ctrl++")), "Ctrl +");
  assertEquals(chordLabel(parseChord("Escape")), "Esc");
  assertEquals(chordLabel(parseChord("Shift+ArrowUp")), "Shift Up");
  assertEquals(chordLabel(parseChord("ContextMenu")), "Menu");
  assertEquals(chordLabel(parseChord("Delete"), "macos"), "⌦");
});

Deno.test("key bindings: single characters are letters, digits and symbols without Ctrl or Alt", () => {
  for (const text of ["V", "Shift+V", "Shift+1", "G", "="]) {
    assert(singleCharacter(parseChord(text)), text);
  }
  for (const text of ["Ctrl+V", "Alt+1", "Escape", "Delete", "F2", "Shift+ArrowLeft"]) {
    assert(!singleCharacter(parseChord(text)), text);
  }
  assert(NAMED_KEYS.has("F1") && NAMED_KEYS.has("F24") && !NAMED_KEYS.has("F25"));
});

Deno.test("key bindings: scopes, and a clash is one chord in a scope two bindings share", () => {
  assertEquals(scopesOf("always"), KEY_SCOPES);
  assertEquals(scopesOf("board"), ["selection", "canvas"]);
  assertEquals(scopesOf("editing"), ["editing"]);
  const clean = keyConflicts([
    { command: "a.b", binding: { keys: "F", when: "canvas" } },
    { command: "a.c", binding: { keys: "F", when: "selection" } },
    { command: "a.d", binding: { keys: "Ctrl+K", when: "editing" } },
    { command: "a.e", binding: { keys: "Ctrl+K", when: "board" } },
  ]);
  assertEquals(clean, []);
  const clash = keyConflicts([
    { command: "a.b", binding: { keys: "Shift+Ctrl+Z", when: "board" } },
    { command: "a.c", binding: { keys: "Ctrl+Shift+Z", when: "selection" } },
  ]);
  assertEquals(clash, ["Ctrl+Shift+Z in selection: a.b and a.c"]);
});

Deno.test("key bindings: the registry refuses a binding that clashes, misreads or takes Ctrl Alt", () => {
  assertThrows(
    () =>
      new CommandRegistry().register(
        withKeys("a.one", [{ keys: "Ctrl+K", when: "board" }]),
        withKeys("a.two", [{ keys: "Ctrl+K", when: "canvas" }]),
      ),
    KeyBindingError,
    "Ctrl+K in canvas",
  );
  // Registered one call after another, the clash is still found.
  const registry = new CommandRegistry().register(
    withKeys("a.one", [{ keys: "D", when: "board" }]),
  );
  assertThrows(
    () => registry.register(withKeys("a.two", [{ keys: "D", when: "always" }])),
    KeyBindingError,
    "clash",
  );
  const bad: Command["keys"][] = [
    [{ keys: "Ctrl+Alt+X", when: "board" }],
    [{ keys: "Ctrl+Alt+Shift+V", when: "board" }],
    [{ keys: "Ctrl+V", when: "board", input: { n: 10 } }],
    [{ keys: "Ctrl+V", when: "board", input: { __proto__: { n: 1 } } }],
    [{ keys: "Ctrl+V", when: "board", input: { m: 1 } }],
    Array.from({ length: MAX_COMMAND_KEYS + 1 }, (_, index) => ({
      keys: `F${index + 1}`,
      when: "board" as const,
    })),
  ];
  for (const keys of bad) {
    assertThrows(() => new CommandRegistry().register(withKeys("a.bad", keys)), KeyBindingError);
  }
  const fine = new CommandRegistry().register(
    withKeys("a.fine", [{ keys: "Ctrl+V", when: "board", input: { n: 2 } }]),
  );
  assertEquals(fine.bindings().length, 1);
});

Deno.test("key bindings: every key in Notorious reads, matches its input and means one thing", () => {
  const registry = createRegistry();
  const bindings = registry.bindings();
  assert(bindings.length > 20, "the board's keys are declared");
  assertEquals(keyConflicts(bindings), []);
  for (const { command, binding } of bindings) {
    const chord = parseChord(binding.keys);
    // Only the copy and paste of a style take Ctrl with Alt (#127, ADR-0183).
    const style = !chord.shift && CTRL_ALT_KEYS.has(chord.key);
    assert(!(chord.primary && chord.alt) || style, `${command} ${binding.keys} uses Ctrl with Alt`);
    registry.get(command)?.input.read(binding.input ?? {}, "input");
  }
  // The settled map's keys for the commands that exist.
  const keysOf = (name: string) =>
    (registry.get(name)?.keys ?? []).map((binding) => binding.keys).sort();
  assertEquals(keysOf("board.history.undo"), ["Ctrl+Z"]);
  assertEquals(keysOf("board.history.redo"), ["Ctrl+Shift+Z", "Ctrl+Y"]);
  assertEquals(keysOf("app.view.fit"), ["Alt+1", "Shift+1"]);
  assertEquals(keysOf("app.view.fit_selection"), ["Alt+2", "Shift+2"]);
  assertEquals(keysOf("app.view.zoom_to"), ["Ctrl+0", "Shift+0"]);
  assertEquals(keysOf("app.view.grid"), ["G"]);
  assertEquals(keysOf("app.view.minimap"), ["M"]);
  assertEquals(keysOf("app.menu.open"), ["ContextMenu", "Shift+F10"]);
  assertEquals(keysOf("app.tool.set"), [], "the tool keys come from the rail's slots");
  for (const command of VIEW_COMMANDS) {
    assertEquals(command.kind, "view");
    assert(command.name.startsWith("app."), command.name);
  }
});
