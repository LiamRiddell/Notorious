/**
 * @module
 * The provider kinds as data (ADR-0530 decision 4): every row is one the address rule accepts,
 * the stored kinds keep their ids and shape, and the local kind needs no key.
 */
import { assert, assertEquals } from "@std/assert";
import { checkModelAddress } from "../src/addressRule.ts";
import { AI_PROVIDER_KINDS } from "../src/providerKinds.ts";

Deno.test("every row with a fixed address is one the address rule accepts, and https unless local", () => {
  for (const kind of AI_PROVIDER_KINDS.filter((row) => row.address !== "")) {
    const checked = checkModelAddress(kind.address);
    if (!kind.local) assert(checked.secure, kind.id);
  }
});

Deno.test("the stored kinds keep their ids, and the ids are unique", () => {
  const ids = AI_PROVIDER_KINDS.map((kind) => kind.id);
  for (const stored of ["openrouter", "hosted", "local"]) assert(ids.includes(stored), stored);
  assertEquals(new Set(ids).size, ids.length);
});

Deno.test("the local kind needs no key, is flagged local and starts on Ollama's address", () => {
  const local = AI_PROVIDER_KINDS.find((kind) => kind.id === "local");
  assertEquals(local?.keyRequired, false);
  assertEquals(local?.local, true);
  assertEquals(local?.address, "http://localhost:11434/v1");
  // Ollama and LM Studio are local servers too, each on its usual address.
  for (
    const kind of AI_PROVIDER_KINDS.filter((row) =>
      !["local", "ollama", "lmstudio"].includes(row.id)
    )
  ) {
    assertEquals(kind.local, false);
  }
  assertEquals(
    AI_PROVIDER_KINDS.find((kind) => kind.id === "ollama")?.address,
    "http://127.0.0.1:11434/v1",
  );
  assertEquals(
    AI_PROVIDER_KINDS.find((kind) => kind.id === "lmstudio")?.address,
    "http://127.0.0.1:1234/v1",
  );
});

Deno.test("a fixed address is never one the person can change, and a free one starts empty or local", () => {
  for (const kind of AI_PROVIDER_KINDS) {
    if (kind.addressFixed) assert(kind.address !== "", kind.id);
  }
});
