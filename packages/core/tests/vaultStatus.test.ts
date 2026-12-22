/**
 * A vault that does not open is told by its real reason (ADR-0319, ADR-0404 §1): a vault an earlier
 * version made reads as made by an earlier version, with the way to bring its boards over, never
 * as damaged; a newer one asks for a newer version, a missing folder is missing, an encrypted one
 * without its key is locked, and only a manifest that does not read is damaged.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { STATUS_MESSAGES, statusOf } from "../src/vaultStatus.ts";

Deno.test("vault status: an earlier version's vault is older, never damaged", () => {
  assertEquals(statusOf("older_format"), "older");
  const words = STATUS_MESSAGES.older;
  assert(words.startsWith("Your files are safe and unchanged."), words);
  assertStringIncludes(words, "made by an earlier version of Notorious");
  assertStringIncludes(words, "JSON Canvas");
  assert(!words.includes("damaged"), words);
});

Deno.test("vault status: each refusal reads as what it is", () => {
  assertEquals(statusOf("newer_format"), "newer");
  assertEquals(statusOf("missing_folder"), "missing");
  assertEquals(statusOf("key_missing"), "locked");
  assertEquals(statusOf("other_key"), "locked");
  assertEquals(statusOf("bad_manifest"), "damaged");
  for (const status of ["missing", "newer", "older", "damaged", "locked"] as const) {
    assert(STATUS_MESSAGES[status].length > 0, status);
  }
});
