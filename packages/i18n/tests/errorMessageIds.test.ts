/**
 * @module
 * Every registered error code can have its words kept in the catalog (#1600): the id the errors
 * module names for it (`errorMessageKey`, and an error's `messageKey`) is a message id the catalog
 * holds, alone and with a part after it, so no slice holding an error's words is refused.
 */
import { assert, assertEquals } from "@std/assert";
import { errorCodeNames, errorMessageKey, FormatError } from "@notorious/validation/errors";
import { catalogOf, MESSAGE_ID, problemsInSource } from "../module.ts";

Deno.test("error message ids: every registered code's id is one the catalog holds", () => {
  const codes = errorCodeNames();
  assert(codes.some((code) => code.includes("-")), "the registry holds hyphenated codes");
  for (const code of codes) {
    const id = errorMessageKey(code);
    assert(MESSAGE_ID.test(id), `${code} names ${id}`);
    assert(MESSAGE_ID.test(`${id}.title`), `${code} with a part`);
  }
});

Deno.test("error message ids: a catalog keeps the words under an error's own messageKey", () => {
  const error = new FormatError({ code: "migration.plugin-left", message: "left" });
  const catalog = catalogOf("en", {
    [error.messageKey]: "Your work is safe",
    [`${error.messageKey}.title`]: "Your work is safe",
  });
  assertEquals(problemsInSource(catalog), [], "the catalog refuses none of them");
  // The hyphenated code itself, as the key used to be, is what the catalog refuses.
  const hyphenated = catalogOf("en", { [`error.${error.code}`]: "Your work is safe" });
  assertEquals(problemsInSource(hyphenated).length, 1);
});
