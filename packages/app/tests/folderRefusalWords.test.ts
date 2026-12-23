/**
 * @module
 * The line shown beside a folder field when the core refuses (#4019): a folder the person did not
 * choose in the folder dialog (they canceled it, or only typed a path) says what to do next, naming
 * Browse; every other failure shows its own message; hostile problem names and non-errors are
 * handled as text and never throw.
 */
import { assertEquals, assertStringIncludes } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { BridgeError } from "../src/bridge.ts";
import { translate } from "../src/language.ts";
import { VAULT_MESSAGES } from "../src/messages/lazy/vault.ts";
import { refusalWords } from "../src/welcome.tsx";

Deno.test("refusalWords: a canceled folder dialog says to press Browse and choose the folder", () => {
  const words = refusalWords(
    new BridgeError("Choose the folder in the dialog to use it", "not_chosen"),
  );
  assertStringIncludes(words, "folder dialog");
  assertStringIncludes(words, "Press Browse");
  assertStringIncludes(words, "try again");
  assertEquals(words.includes("{"), false, "no placeholder is left in the words");
});

Deno.test("refusalWords: the words are the catalog's, with the Browse button's own label", () => {
  assertEquals(
    typeof Object.getOwnPropertyDescriptor(VAULT_MESSAGES, "welcome.folderNotChosen")?.value,
    "string",
  );
  assertEquals(
    refusalWords(new BridgeError("x", "not_chosen")),
    translate("welcome.folderNotChosen", { browse: translate("folderField.browse") }),
  );
});

Deno.test("refusalWords: any other refusal shows its own message", () => {
  assertEquals(
    refusalWords(new BridgeError("This folder is not a vault", "not_a_vault")),
    "This folder is not a vault",
  );
  assertEquals(refusalWords(new BridgeError("closed")), "closed");
  assertEquals(refusalWords(new Error("disk full")), "disk full");
});

Deno.test("refusalWords: things that are not errors, look-alike and prototype problem names are plain text", () => {
  assertEquals(refusalWords("plain"), "plain");
  assertEquals(refusalWords(null), "null");
  assertEquals(refusalWords(undefined), "undefined");
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(refusalWords(new BridgeError("msg", word)), "msg", word);
  }
  for (
    const look of ["not_chosen ", "NOT_CHOSEN", "not-chosen", "not_chosen\u200b", "not_chоsen"]
  ) {
    assertEquals(refusalWords(new BridgeError("msg", look)), "msg", look);
  }
  for (const text of ["", "<script>alert(1)</script>"]) {
    assertEquals(refusalWords(new BridgeError(text, "other")), text);
  }
});

Deno.test("refusalWords: an oversized message stays text and does not throw", () => {
  assertEquals(typeof refusalWords(new BridgeError("x".repeat(10000), "other")), "string");
});
