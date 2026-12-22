/**
 * Storing a file is the core's (ADR-0404 §3, #1665): no plugin owns `vault.file.store`,
 * `vault.image.store` or the asset registry's commands, so a file is stored with tables and
 * images off.
 */
import { assertEquals } from "@std/assert";
import { pluginOfCommand } from "../module.ts";

Deno.test("core file store: no plugin owns a file store or an asset command", () => {
  for (
    const name of [
      "vault.file.store",
      "vault.image.store",
      "vault.asset.store",
      "vault.asset.file",
      "vault.asset.read",
      "vault.asset.trash",
    ]
  ) {
    assertEquals(pluginOfCommand(name), undefined, name);
  }
});
