/**
 * @module
 * Alt+PageDown and Alt+PageUp in a thread card's reply box (#1907, commentStepKeys.ts): exactly
 * Alt and one of the two keys steps, a held key steps once, an input method composing, an open
 * mention list and every other chord are not steps, hostile key names are none, and the registry's
 * own bindings for the two commands stay for the board alone, so a chat box, a sticky's editor, a
 * rename field and the search box (text fields, the editing scope) never run them.
 */
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { createRegistry, KEY_SCOPES, scopesOf } from "@notorious/commands";
import { COMMENTS_COMMANDS } from "../src/commentCommands.ts";
import { cardStepOf, type StepPress } from "../src/commentStepKeys.ts";

/**
 * A press of `key` with Alt held, and any other field given.
 */
function press(key: string, more: Partial<StepPress> = {}): StepPress {
  return {
    key,
    altKey: true,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    ...more,
  };
}

Deno.test("card step: Alt with PageDown steps on and Alt with PageUp steps back", () => {
  assertEquals(cardStepOf(press("PageDown"), false), { direction: 1, run: true });
  assertEquals(cardStepOf(press("PageUp"), false), { direction: -1, run: true });
});

Deno.test("card step: a held key steps once, its repeats swallowed", () => {
  assertEquals(cardStepOf(press("PageDown", { repeat: true }), false), {
    direction: 1,
    run: false,
  });
});

Deno.test("card step: composing, an open mention list and every other chord are not steps", () => {
  assertEquals(cardStepOf(press("PageDown", { isComposing: true }), false), null);
  assertEquals(cardStepOf(press("PageDown"), true), null);
  const others: StepPress[] = [
    press("PageDown", { altKey: false }),
    press("PageDown", { ctrlKey: true }),
    press("PageDown", { metaKey: true }),
    press("PageDown", { shiftKey: true }),
    press("ArrowDown"),
    press("Home"),
    press("n"),
    press("N"),
    press("Enter"),
    press("Escape"),
  ];
  for (const other of others) assertEquals(cardStepOf(other, false), null, other.key);
});

Deno.test("hostile: odd key names, prototype words and look-alikes are no step", () => {
  const names = [
    ...PROTOTYPE_WORDS,
    ...TEXT_EDGES,
    "pagedown",
    "PageDown ",
    "PageDown\u200B",
    "P\u0430geDown",
    "PageDown".repeat(10_000),
    "",
  ];
  for (const name of names) assertEquals(cardStepOf(press(name), false), null, name.slice(0, 20));
  // A press with no fields at all, as a faulty event gives, is no step.
  assertEquals(cardStepOf({}, false), null);
});

Deno.test("step keys: the registry binds them for the board alone, never for a text field's scope", () => {
  const registry = createRegistry([COMMENTS_COMMANDS]);
  for (const name of ["app.comment.next", "app.comment.previous"]) {
    const [binding] = registry.get(name)?.keys ?? [];
    assert(binding !== undefined, name);
    const scopes = scopesOf(binding.when);
    // A text field is the editing scope: a chat box, a sticky's or text block's editor, a rename
    // field and the search box are all there, and Alt+PageDown in them is theirs.
    assert(!scopes.includes("editing"), `${name} is bound for ${scopes.join(", ")}`);
    assertEquals([...scopes].sort(), KEY_SCOPES.filter((scope) => scope !== "editing").sort());
  }
});
