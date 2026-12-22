/**
 * What the agent reads of `vault.content.add` (ADR-0505): an agent's add is written as the agent on
 * a connection the core holds, so it is no step of the agent's own undo history. The description
 * says that plainly and never promises the agent that its undo takes the block back; the core's
 * behavior it describes is pinned in `agentContentAddAsAgent.test.ts` (the agent's own undo after an
 * add goes to its earlier change).
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { VAULT_CONTENT_ADD } from "../module.ts";

Deno.test("content add description: it says the add is not one of the agent's own undo steps, and what takes it back", () => {
  const words = VAULT_CONTENT_ADD.description.replace(/\s+/g, " ");
  assert(words.includes("not one of your own undo steps"), words);
  assert(words.includes("your own undo does not take it back"), words);
  assert(words.includes("remove the block"), words);
  assert(words.includes("undo by author") || words.includes("undo your changes"), words);
});

Deno.test("content add description: it says the undo by author takes the first content back with the block (#2730)", () => {
  const words = VAULT_CONTENT_ADD.description.replace(/\s+/g, " ");
  assert(words.includes("takes the block back with its first content"), words);
  assertFalse(words.includes("its content stays in its document"), words);
});

Deno.test("content add description: it makes no promise the add is undone with the block and its content together", () => {
  const words = VAULT_CONTENT_ADD.description.toLowerCase();
  assertFalse(words.includes("undo takes back the block"), words);
  assertFalse(words.includes("one undo step"), words);
  assertEquals(VAULT_CONTENT_ADD.effect, "write");
});
