/**
 * A vault an earlier Notorious made is refused by name as `older_format` before anything is
 * written (ADR-0404 §1): a format 1 manifest with no ledger, as the builds before vault format 3
 * wrote them, a format 2 one, and their folders left byte for byte as they were.
 */
import { assertEquals, assertRejects, assertThrows } from "@std/assert";
import { join } from "@std/path";
import { openVault, parseManifest, VAULT_FORMAT_VERSION, VaultError } from "../module.ts";
import { removeWithRetry } from "#test-kit";

const ID = "01M7TB9KXRRMZ8MNMHH0CA2XCN";

Deno.test("older format: vault format 3 is what this build reads and writes", () => {
  assertEquals(VAULT_FORMAT_VERSION, 3);
});

Deno.test("older format: a format 1 or 2 manifest is refused as older_format, never damaged", () => {
  for (const format of [1, 2]) {
    const text = JSON.stringify({ format, id: ID, createdAt: "2026-11-19T16:47:32.792Z" });
    const error = assertThrows(() => parseManifest(text), VaultError);
    assertEquals(error.problem, "older_format", String(format));
  }
});

Deno.test("older format: opening an earlier build's vault refuses it and writes nothing", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-older-" }));
  try {
    const folder = join(root, "My vault");
    await Deno.mkdir(join(folder, "tree"), { recursive: true });
    const manifest = JSON.stringify(
      { format: 1, id: ID, createdAt: "2026-11-19T16:47:32.792Z" },
      null,
      2,
    ) + "\n";
    await Deno.writeTextFile(join(folder, "notorious.json"), manifest);
    const error = await assertRejects(() => openVault(folder), VaultError);
    assertEquals(error.problem, "older_format");
    assertEquals(await Deno.readTextFile(join(folder, "notorious.json")), manifest);
    const names = [...Deno.readDirSync(folder)].map((entry) => entry.name).sort();
    assertEquals(names, ["notorious.json", "tree"], "nothing is written");
  } finally {
    await removeWithRetry(root);
  }
});
