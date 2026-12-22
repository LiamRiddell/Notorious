/**
 * @module
 * The banner on a board whose edits wait for a plugin update (#3565, ADR-0319): its words are the
 * catalog's under the error's code and say the work is safe first; it shows only for a board the
 * snapshot's `plugins.held` names exactly, and for nothing else. Hostile: prototype words, case and
 * prefix look-alikes, empty ids and a full list of a thousand.
 */
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { PROTOTYPE_WORDS } from "#test-kit";
import { errorMessageKey } from "@notorious/validation/errors";
import { VAULT_MESSAGES } from "../src/messages/lazy/vault.ts";
import { HELD_BOARD_WORDS, HeldBoardBanner, isHeldBoard } from "../src/heldBoardBanner.tsx";

const BOARD = "01JB8Q00000000000000000BRD";

Deno.test("its words are the catalog's under the error's code", () => {
  const base = errorMessageKey("migration.plugin-held");
  assertEquals(base, "error.migration.pluginHeld");
  for (const key of Object.values(HELD_BOARD_WORDS)) {
    assertStringIncludes(key, `${base}.`);
    assertEquals(typeof Object.getOwnPropertyDescriptor(VAULT_MESSAGES, key)?.value, "string", key);
  }
});

Deno.test("the board is held only when its id is exactly in the list", () => {
  assert(isHeldBoard([BOARD], BOARD));
  assertFalse(isHeldBoard([], BOARD));
  assertFalse(isHeldBoard(undefined, BOARD));
  assertFalse(isHeldBoard([BOARD], null));
  assertFalse(isHeldBoard([BOARD], undefined));
  assertFalse(isHeldBoard([BOARD], ""));
  assertFalse(isHeldBoard([BOARD], BOARD.toLowerCase()));
  assertFalse(isHeldBoard([BOARD], BOARD.slice(0, 10)));
  assertFalse(isHeldBoard([BOARD], `${BOARD}x`));
});

Deno.test("hostile: prototype words and a full list name no board but their own", () => {
  for (const word of PROTOTYPE_WORDS) {
    assertFalse(isHeldBoard([BOARD], word), word);
    assert(isHeldBoard([word], word), "an id is an id");
  }
  const full = Array.from({ length: 1_000 }, (_, index) => `ID${index}`);
  assertFalse(isHeldBoard(full, BOARD));
  assert(isHeldBoard([...full, BOARD], BOARD));
});

Deno.test("the banner draws nothing until its words are in, and nothing for a board not held", () => {
  assertEquals(renderToStaticMarkup(<HeldBoardBanner held={[]} document={BOARD} />), "");
  assertEquals(renderToStaticMarkup(<HeldBoardBanner held={["X"]} document={BOARD} />), "");
  assertEquals(renderToStaticMarkup(<HeldBoardBanner held={[BOARD]} />), "");
});

Deno.test("the banner for a held board draws its calm words with a status role", () => {
  const markup = renderToStaticMarkup(<HeldBoardBanner held={[BOARD]} document={BOARD} />);
  assertStringIncludes(markup, "data-held-board-banner");
  assertStringIncludes(markup, 'role="status"');
  assertFalse(markup.includes('role="alert"'));
  assertStringIncludes(markup, VAULT_MESSAGES[HELD_BOARD_WORDS.title]);
});
