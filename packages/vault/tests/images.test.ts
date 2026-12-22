/**
 * @module
 * Pictures in the vault (#176, ADR-0117): a picture file is stored once by the SHA-256 of its
 * bytes under `blobs/`, after its header is read, and read back checked against its name; a file
 * that is no picture Notorious shows, past its limits or damaged on disk is refused by name with
 * nothing written; and the worker takes `vault.image.put` and `vault.image.get` only in their form.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, VALUE_EDGES } from "#test-kit";
import { MAX_IMAGE_FILE } from "@notorious/protocol";
import {
  handleVaultMessage,
  newId,
  sha256Hex,
  TEMPORARY_SUFFIX,
  type VaultReply,
  VaultService,
  VaultWorkerState,
} from "../module.ts";

/**
 * A PNG's signature and header for a picture `width` by `height`, and a few bytes after it.
 */
function png(width: number, height: number, tail = 7): Uint8Array {
  const header = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13];
  const ihdr = [0x49, 0x48, 0x44, 0x52];
  const side = (
    value: number,
  ) => [value >>> 24, (value >>> 16) & 255, (value >>> 8) & 255, value & 255];
  return new Uint8Array([...header, ...ihdr, ...side(width), ...side(height), 8, 6, 0, 0, 0, tail]);
}

/**
 * A fresh vault, closed and removed after `run`.
 */
async function withVault(
  run: (vault: VaultService, folder: string) => Promise<void>,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-images-" }));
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
  } catch {
    return [];
  }
}

/**
 * The registry id and extension a stored picture is named by (ADR-0486).
 */
const ASSET_NAME = /^[0-9A-HJKMNP-TV-Z]{26}\.png$/;

Deno.test("vault images: a picture is stored once as an asset, with its size, and read back", async () => {
  await withVault(async (vault, folder) => {
    const bytes = png(4000, 3000);
    const stored = await vault.putImage(bytes);
    assert(ASSET_NAME.test(stored.asset), stored.asset);
    assertEquals([stored.width, stored.height], [4000, 3000]);
    // The same file dropped twice is one asset, and so one blob, that both blocks name.
    assertEquals(await vault.putImage(bytes.slice()), stored);
    assertEquals(blobFiles(folder), [await sha256Hex(bytes)]);
    const assets = await vault.assets();
    assertEquals(assets.registry.size, 1);
    assertEquals(await vault.getImage(stored.asset), bytes);
    assert(blobFiles(folder).every((name) => !name.endsWith(TEMPORARY_SUFFIX)));
  });
});

Deno.test("vault images: a file that is no picture, or past its limits, is refused and nothing written", async () => {
  await withVault(async (vault, folder) => {
    const program = new TextEncoder().encode("MZ\u0090\u0000 this program cannot be run");
    const bomb = new Uint8Array(20_000);
    bomb.set(png(100_000, 100_000));
    const over = new Uint8Array(MAX_IMAGE_FILE + 1);
    over.set(png(10, 10));
    const refusals: [Uint8Array, string][] = [
      [new Uint8Array(0), "empty"],
      [program, "PNG, JPEG, GIF, WebP, BMP or SVG"],
      [bomb, "32 megapixels"],
      [over, "30 MB"],
      [png(10, 10).subarray(0, 18), "damaged"],
    ];
    for (const [bytes, reason] of refusals) {
      await assertRejects(() => vault.putImage(bytes), Error, reason);
    }
    assertEquals(blobFiles(folder), []);
  });
});

Deno.test("vault images: a name that is not an image's, or bytes changed on disk, are refused", async () => {
  await withVault(async (vault, folder) => {
    const stored = await vault.putImage(png(64, 48));
    const id = stored.asset.slice(0, 26);
    for (
      const name of [`${id}.bin`, `../${id}.png`, `${id.toLowerCase()}.png`, "", "x.png", id]
    ) {
      await assertRejects(() => vault.getImage(name), Error);
    }
    // An id the registry does not hold, and a blob an older board named that is not here.
    await assertRejects(() => vault.getImage(`${"0".repeat(26)}.png`), Error);
    await assertRejects(() => vault.getImage(`${"0".repeat(64)}.png`), Error);
    // A copy changed after it was stored no longer matches its name.
    const [blob = ""] = blobFiles(folder);
    await Deno.writeFile(join(folder, "blobs", blob), png(64, 48, 9));
    await assertRejects(() => vault.getImage(stored.asset), Error, "do not match");
  });
});

Deno.test("vault images: a blob an older board named is still read, by its own name", async () => {
  await withVault(async (vault, folder) => {
    const bytes = png(8, 8);
    const legacy = `${await sha256Hex(bytes)}.png`;
    await Deno.mkdir(join(folder, "blobs"), { recursive: true });
    await Deno.writeFile(join(folder, "blobs", legacy), bytes);
    assertEquals(await vault.getImage(legacy), bytes);
    // A name that is neither an id nor a blob of this vault's bytes is refused.
    await Deno.writeFile(join(folder, "blobs", legacy), png(8, 8, 9));
    await assertRejects(() => vault.getImage(legacy), Error, "do not match");
  });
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

Deno.test("vault images: the worker takes a picture's bytes and a blob name, and nothing else", async () => {
  const asset = `${"ab".repeat(32)}.webp`;
  assertEquals(offer({ type: "vault.image.put", id: 1, bytes: png(1, 1) }), true);
  assertEquals(offer({ type: "vault.image.get", id: 2, asset }), true);
  const refusals: [Record<string, unknown>, string][] = [
    [{ type: "vault.image.put", id: 1, bytes: [137, 80] }, "vault.image.put.bytes"],
    [{ type: "vault.image.put", id: 1, bytes: new ArrayBuffer(4) }, "bytes"],
    [{ type: "vault.image.put", id: 1, bytes: new Uint8Array(MAX_IMAGE_FILE + 1) }, "bytes"],
    [{ type: "vault.image.get", id: 1, asset: `../${asset}` }, "vault.image.get.asset"],
    [{ type: "vault.image.get", id: 1, asset: asset.replace("webp", "exe") }, "asset"],
    [{ type: "vault.image.get", id: 1, asset, extra: 1 }, 'unexpected field "extra"'],
  ];
  for (const [message, problem] of refusals) {
    const refusal = offer(message);
    assert(typeof refusal === "string" && refusal.includes(problem), `${refusal}`);
  }
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      assert(typeof offer({ type: "vault.image.get", id: 1, asset: word }) === "string", word);
    }
    for (const bytes of VALUE_EDGES) {
      assert(typeof offer({ type: "vault.image.put", id: 1, bytes }) === "string");
    }
  });
  // Let the two taken to run settle against the missing vault.
  await new Promise((resolve) => setTimeout(resolve, 20));
});

Deno.test("images: pasting a picture over a damaged copy of it repairs the blob and the health lists the old file (#1119)", async () => {
  await withVault(async (vault, folder) => {
    const bytes = png(64, 48);
    // The blob is named as the vault names it (a plain vault: the SHA-256, no extension).
    const blob = await sha256Hex(bytes);
    await Deno.mkdir(join(folder, "blobs"), { recursive: true });
    await Deno.writeFile(join(folder, "blobs", blob), bytes.subarray(0, 10));
    const stored = await vault.putImage(bytes);
    assertEquals(await vault.getImage(stored.asset), bytes);
    const replaced = vault.health().skipped.filter((file) =>
      file.problem === "replaced_damaged_blob"
    );
    assertEquals(replaced.length, 1);
    assert(replaced[0]?.path.startsWith(`blobs/${blob}.damaged-`));
    assertEquals(blobFiles(folder).length, 2);
  });
});
