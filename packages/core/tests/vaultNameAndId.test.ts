/**
 * The checks the core makes before it touches a vault's folder: whether a name can be a vault
 * folder's name on every system, and the id in a folder's vault file, read without trusting it.
 */
import { assertEquals } from "@std/assert";
import { join } from "@std/path";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { MANIFEST_FILE } from "@notorious/vault";
import { isVaultName } from "../src/vaultNames.ts";
import { vaultIdIn } from "../src/vaultFiles.ts";

const ID = "01JB8Q00000000000000000VAT";

Deno.test("isVaultName: ordinary names, and the 100 character limit", () => {
  for (const name of ["My vault", "Notes 2026", "a", "Café", "x".repeat(100), "v.1", "..a"]) {
    assertEquals(isVaultName(name), true, name);
  }
  assertEquals(isVaultName("x".repeat(101)), false);
  assertEquals(isVaultName(""), false);
});

Deno.test("isVaultName: reserved characters, control characters and dot-only names", () => {
  const refused = [
    "a<b",
    "a>b",
    "a:b",
    'a"b',
    "a/b",
    "a\\b",
    "a|b",
    "a?b",
    "a*b",
    ".",
    "..",
    "...",
    "a\u0000b",
    "a\tb",
    "a\nb",
    "a\u001fb",
  ];
  for (const name of refused) assertEquals(isVaultName(name), false, JSON.stringify(name));
  // DEL and the characters past it are allowed by every system, as they were before.
  assertEquals(isVaultName("a\u007fb"), true);
  assertEquals(isVaultName("a​b"), true);
});

Deno.test("isVaultName: hostile: prototype names are plain names, and odd text never throws", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) assertEquals(isVaultName(word), true, word);
    for (const name of TEXT_EDGES) assertEquals(typeof isVaultName(name), "boolean");
  });
});

Deno.test("vaultIdIn: the id in a folder's vault file, and null for anything else", async () => {
  const root = await Deno.makeTempDir({ prefix: "notorious-vault-id-" });
  const write = (text: string) => Deno.writeTextFile(join(root, MANIFEST_FILE), text);
  try {
    // No file, then a real one, then every way a vault file can fail to name a vault.
    assertEquals(await vaultIdIn(root), null, "no vault file");
    await write(JSON.stringify({ id: ID, format: 3 }));
    assertEquals(await vaultIdIn(root), ID);
    const others = [
      "not json",
      "[]",
      "null",
      JSON.stringify({ id: ID.toLowerCase() }),
      JSON.stringify({ id: `${ID}X` }),
      JSON.stringify({ id: "../../x" }),
      JSON.stringify({ id: 7 }),
      `{"__proto__": {"id": "${ID}"}}`,
      JSON.stringify({ id: ID, padding: "x".repeat(10_000) }),
    ];
    for (const text of others) {
      await write(text);
      assertEquals(await vaultIdIn(root), null, text.slice(0, 40));
    }
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("vaultIdIn: hostile: a prototype name as the id is never one", async () => {
  const root = await Deno.makeTempDir({ prefix: "notorious-vault-id-" });
  try {
    await expectPrototypeUntouched(async () => {
      for (const word of PROTOTYPE_WORDS) {
        await Deno.writeTextFile(join(root, MANIFEST_FILE), JSON.stringify({ id: word }));
        assertEquals(await vaultIdIn(root), null, word);
      }
    });
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("isVaultName: a name Windows keeps for a device, or one ending in a dot, is refused (#799)", () => {
  for (const name of ["CON", "con", "NUL.backup", "COM¹", "LPT³", "CONIN$", "CONOUT$", "CON "]) {
    assertEquals(isVaultName(name), false, name);
  }
  assertEquals(isVaultName("Trip."), false, "Windows drops a trailing dot");
  for (const name of ["Console", "COM10", "Concert notes", "LPT", "Trip.2026"]) {
    assertEquals(isVaultName(name), true, name);
  }
});
