/**
 * @module
 * A table row's files in the vault (#1411, ADR-0331): a file is stored once by the SHA-256 of its
 * bytes under `blobs/`, its kind read again by the worker, and read back checked against its
 * name; a kind the vault does not keep is refused with nothing written; a blob still on its way
 * says so; a full drive is said plainly; and the worker takes `vault.file.put` and
 * `vault.file.get` only in their form, the vault's blob kinds held to a row's.
 */
import { assert, assertEquals, assertInstanceOf, assertMatch, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { TABLE_FILE_EXTENSIONS } from "@notorious/protocol";
import { IOError, NotFoundError } from "@notorious/validation/errors";
import {
  BLOB_EXTENSIONS,
  fullDriveRefusal,
  handleVaultMessage,
  newId,
  sha256Hex,
  type VaultReply,
  VaultService,
  VaultWorkerState,
} from "../module.ts";
import { RowFileRefused } from "../src/vaultFiles.ts";

/**
 * A fresh vault, closed and removed after `run`.
 */
async function withVault(
  run: (vault: VaultService, folder: string) => Promise<void>,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-row-files-" }));
  const folder = join(root, "vault");
  const vault = await VaultService.start(folder, newId(), true);
  try {
    await run(vault, folder);
  } finally {
    await vault.close();
    await Deno.remove(root, { recursive: true });
  }
}

/**
 * The files in the vault's blobs folder, none when it has not been made.
 */
function blobFiles(folder: string): string[] {
  try {
    return [...Deno.readDirSync(join(folder, "blobs"))].map((entry) => entry.name).sort();
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return [];
    throw error;
  }
}

Deno.test("row files: the vault keeps the kinds a row holds, and no other", () => {
  assertEquals([...BLOB_EXTENSIONS].sort(), [...TABLE_FILE_EXTENSIONS].sort());
});

Deno.test("row files: a file is stored once as an asset, named as it was, and read back", async () => {
  await withVault(async (vault, folder) => {
    const bytes = new TextEncoder().encode("%PDF-1.7\nhello\n%%EOF\n");
    const stored = await vault.putFile(bytes, "C:\\Users\\Ana\\Trip\\Plan.pdf");
    assertMatch(stored.asset, /^[0-9A-HJKMNP-TV-Z]{26}\.pdf$/);
    assertEquals([stored.name, stored.bytes], ["Plan.pdf", bytes.length]);
    // The same file attached twice is one asset (and one blob) that both rows name.
    assertEquals((await vault.putFile(bytes.slice(), "Copy.pdf")).asset, stored.asset);
    assertEquals(blobFiles(folder), [await sha256Hex(bytes)]);
    assertEquals(await vault.getFile(stored.asset), bytes);
  });
});

Deno.test("hostile: a kind the vault does not keep, or bytes that are not their name's, write nothing", async () => {
  await withVault(async (vault, folder) => {
    const program = new TextEncoder().encode("MZ this program cannot be run");
    for (
      const [bytes, name] of [
        [program, "setup.exe"],
        [program, "photo\u202egnp.exe"],
        [program, "report.pdf"],
        [program, "photo.png"],
        [new Uint8Array([0, 1]), "notes.txt"],
      ] as const
    ) {
      await assertRejects(() => vault.putFile(bytes, name), RowFileRefused);
    }
    assertEquals(blobFiles(folder), []);
  });
});

Deno.test("row files: a blob not here yet says so, and names that are no row file's are refused", async () => {
  await withVault(async (vault, folder) => {
    const missing = `${"0".repeat(64)}.pdf`;
    await assertRejects(() => vault.getFile(missing), NotFoundError, "hasn't reached this vault");
    for (const name of ["../../etc/passwd", `${"a".repeat(64)}.exe`, "", "x.pdf"]) {
      await assertRejects(() => vault.getFile(name), Error);
    }
    // A copy changed after it was stored no longer matches its name.
    const stored = await vault.putFile(new TextEncoder().encode("a,b\n"), "list.csv");
    const [blob = ""] = blobFiles(folder);
    await Deno.writeFile(join(folder, "blobs", blob), new TextEncoder().encode("x"));
    await assertRejects(() => vault.getFile(stored.asset), Error, "do not match");
  });
});

Deno.test("row files: a drive with no room is said plainly, any other failure as it is", () => {
  const full = fullDriveRefusal(new Error("There is not enough space on the disk. (os error 112)"));
  assertInstanceOf(full, IOError);
  assert(full.message.includes("isn't enough space"));
  assertEquals(fullDriveRefusal(new Error("Access is denied. (os error 5)")), null);
  assertEquals(fullDriveRefusal("os error 1120"), null);
});

/**
 * What the worker does with `data` right away: false when it is not the vault's, the refusal's
 * message when it is refused, or true when it was taken to run.
 */
function offer(data: unknown): boolean | string {
  const replies: VaultReply[] = [];
  const taken = handleVaultMessage(new VaultWorkerState(), data, [], (reply) => {
    replies.push(reply);
  });
  if (!taken) return false;
  const [reply] = replies;
  if (reply === undefined) return true;
  assert(reply.type === "error" && reply.code === "invalid_message", JSON.stringify(reply));
  return reply.message;
}

Deno.test("row files: the worker takes a file's bytes and name, and a blob name, and nothing else", async () => {
  const asset = `${"ab".repeat(32)}.pdf`;
  assertEquals(offer({ type: "vault.file.put", id: 1, bytes: new Uint8Array(1), name: "a" }), true);
  assertEquals(offer({ type: "vault.file.get", id: 2, asset }), true);
  await expectPrototypeUntouched(() => {
    const refused: unknown[] = [
      { type: "vault.file.put", id: 1, bytes: "AAAA", name: "a.pdf" },
      { type: "vault.file.put", id: 1, bytes: new Uint8Array(1), name: "" },
      { type: "vault.file.put", id: 1, bytes: new Uint8Array(1) },
      { type: "vault.file.get", id: 2, asset: "../../etc/passwd" },
      { type: "vault.file.get", id: 2, asset: `${"ab".repeat(32)}.exe` },
      ...PROTOTYPE_WORDS.map((word) => ({ type: "vault.file.get", id: 2, asset, [word]: 1 })),
    ];
    for (const data of refused) assertEquals(typeof offer(data), "string", JSON.stringify(data));
  });
});
