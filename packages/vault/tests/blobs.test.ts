import { assert, assertEquals, assertRejects, assertThrows } from "@std/assert";
import { join } from "@std/path";
import { PROTOTYPE_WORDS } from "#test-kit";
import { IMAGE_EXTENSIONS } from "@notorious/protocol";
import {
  BlobError,
  createVault,
  getBlob,
  putBlob,
  sha256Hex,
  TEMPORARY_SUFFIX,
} from "../module.ts";
import { checkExtension } from "../src/blobs.ts";

async function withVault(fn: (root: string) => Promise<void>): Promise<void> {
  const base = await Deno.makeTempDir({ prefix: "notorious-blob-" });
  try {
    await fn(join(base, "v"));
  } finally {
    await Deno.remove(base, { recursive: true });
  }
}

Deno.test("blobs: stored once under their hash, and read back checked", async () => {
  await withVault(async (root) => {
    const { storage } = await createVault(root);
    const bytes = new TextEncoder().encode("a picture");
    const name = await putBlob(storage, bytes, "png");
    assertEquals(name, `${await sha256Hex(bytes)}.png`);
    assertEquals(
      await putBlob(storage, bytes, "png"),
      name,
      "the same bytes again cost nothing",
    );
    assertEquals(await getBlob(storage, name), bytes);
    const empty = await putBlob(storage, new Uint8Array(0), "bin");
    assertEquals((await getBlob(storage, empty)).byteLength, 0);
    const files = [...Deno.readDirSync(join(root, "blobs"))].map((entry) => entry.name);
    assertEquals(
      files.filter((name) => name.endsWith(TEMPORARY_SUFFIX)),
      [],
      "no temporary files left",
    );
  });
});

Deno.test("blobs: a changed blob, a bad name or a bad type is refused by name", async () => {
  // A blob is rewritten behind the vault's back, then read with names and types that are wrong.
  await withVault(async (root) => {
    // Store a blob, then replace its bytes on disk so its name no longer matches its content.
    const { storage } = await createVault(root);
    const name = await putBlob(storage, new Uint8Array([1, 2, 3]), "png");
    await Deno.chmod(join(root, "blobs", name), 0o644).catch(() => {});
    await Deno.remove(join(root, "blobs", name));
    await Deno.writeFile(join(root, "blobs", name), new Uint8Array([1, 2, 4]));
    await assertRejects(() => getBlob(storage, name), BlobError, "do not match");
    for (
      const bad of [
        "x.png",
        `${"0".repeat(64)}.exe`,
        `${"0".repeat(64)}`,
        "../secret",
        ...PROTOTYPE_WORDS,
      ]
    ) {
      await assertRejects(() => getBlob(storage, bad), BlobError);
    }
    for (const ext of ["exe", "PNG", "", "../png", "__proto__", "constructor", "png\u0000"]) {
      await assertRejects(
        () => putBlob(storage, new Uint8Array(1), ext),
        BlobError,
        "a blob is one of",
      );
    }
    // A caller outside TypeScript can pass text for the bytes, so the call goes around the types.
    const notBytes = ["text", [1, 2], { length: 1 }, null, new ArrayBuffer(1), new Uint16Array(1)];
    for (const [index, value] of notBytes.entries()) {
      const error = await assertRejects(
        () => Reflect.apply(putBlob, undefined, [storage, value, "png"]),
        BlobError,
        "a blob's content is bytes",
      );
      assertEquals(error.problem, "not_bytes", `case ${index}`);
    }
  });
});

Deno.test("blobs: checkExtension takes the kinds a vault keeps and refuses everything else", () => {
  assertEquals(checkExtension("png"), "png");
  // Every extension an image's picture may have is one a blob takes (ADR-0117).
  for (const extension of Object.values(IMAGE_EXTENSIONS)) {
    assertEquals(checkExtension(extension), extension);
  }
  for (const bad of ["PNG", "png ", "", ".png", "exe", 7, null, undefined, ...PROTOTYPE_WORDS]) {
    assertThrows(() => checkExtension(bad), BlobError, "a blob is one of");
  }
});

/**
 * Writes `damaged` where the blob of `bytes` belongs and answers the blob's name.
 */
async function plantDamaged(root: string, bytes: Uint8Array, damaged: Uint8Array): Promise<string> {
  const name = `${await sha256Hex(bytes)}.png`;
  await Deno.mkdir(join(root, "blobs"), { recursive: true });
  await Deno.writeFile(join(root, "blobs", name), damaged);
  return name;
}

Deno.test("blobs: a whole copy already there is left alone and nothing is written (#1119)", async () => {
  await withVault(async (root) => {
    const { storage } = await createVault(root);
    const bytes = new TextEncoder().encode("a picture");
    const name = await putBlob(storage, bytes, "png");
    const before = await Deno.stat(join(root, "blobs", name));
    const heard: string[] = [];
    assertEquals(await putBlob(storage, bytes, "png", (aside) => heard.push(aside)), name);
    assertEquals(heard, []);
    assertEquals((await Deno.stat(join(root, "blobs", name))).mtime, before.mtime);
    assertEquals([...Deno.readDirSync(join(root, "blobs"))].length, 1);
  });
});

Deno.test("blobs: a truncated or empty copy is set aside and the good bytes take its name (#1119)", async () => {
  for (const damage of [new Uint8Array([1, 2]), new Uint8Array(0)]) {
    await withVault(async (root) => {
      const { storage } = await createVault(root);
      const bytes = new TextEncoder().encode("a whole picture");
      const name = await plantDamaged(root, bytes, damage);
      await assertRejects(() => getBlob(storage, name), BlobError, "do not match");
      const heard: string[] = [];
      assertEquals(await putBlob(storage, bytes, "png", (aside) => heard.push(aside)), name);
      // The paste repaired it: the name reads back whole.
      assertEquals(await getBlob(storage, name), bytes);
      // The damaged copy is kept under a name no reader takes for a blob, and the caller hears.
      assertEquals(heard.length, 1);
      assert(heard[0]?.startsWith(`blobs/${name}.damaged-`));
      assertEquals(await Deno.readFile(join(root, heard[0] ?? "")), damage);
      await assertRejects(() => getBlob(storage, (heard[0] ?? "").slice("blobs/".length)));
    });
  }
});

Deno.test("blobs: two puts of the same bytes over a damaged copy leave one whole blob and one aside (#1119)", async () => {
  await withVault(async (root) => {
    const { storage } = await createVault(root);
    const bytes = new TextEncoder().encode("pasted twice at once");
    const name = await plantDamaged(root, bytes, new Uint8Array([9]));
    const heard: string[] = [];
    const results = await Promise.all(
      Array.from(
        { length: 4 },
        () => putBlob(storage, bytes, "png", (aside) => heard.push(aside)),
      ),
    );
    assertEquals(results, [name, name, name, name]);
    assertEquals(await getBlob(storage, name), bytes);
    assertEquals(heard.length, 1, "the good copy was never set aside by the second put");
    assertEquals([...Deno.readDirSync(join(root, "blobs"))].length, 2);
  });
});

Deno.test("blobs: a link in place of a damaged blob is refused by the fence, not followed (#1119)", async () => {
  await withVault(async (root) => {
    const { storage } = await createVault(root);
    const bytes = new TextEncoder().encode("behind a link");
    const name = `${await sha256Hex(bytes)}.png`;
    const other = join(root, "elsewhere.bin");
    await Deno.writeFile(other, new Uint8Array([7, 7]));
    await Deno.mkdir(join(root, "blobs"), { recursive: true });
    try {
      await Deno.symlink(other, join(root, "blobs", name));
    } catch {
      return; // links cannot be made here without rights; the fence's own tests cover them
    }
    await assertRejects(() => putBlob(storage, bytes, "png"));
    assertEquals(await Deno.readFile(other), new Uint8Array([7, 7]), "nothing written through it");
  });
});

Deno.test("blobs: a folder in place of the blob is refused by name, not removed (#1119)", async () => {
  await withVault(async (root) => {
    const { storage } = await createVault(root);
    const bytes = new TextEncoder().encode("a folder is in the way");
    const name = `${await sha256Hex(bytes)}.png`;
    await Deno.mkdir(join(root, "blobs", name), { recursive: true });
    await assertRejects(() => putBlob(storage, bytes, "png"));
    assert((await Deno.stat(join(root, "blobs", name))).isDirectory);
  });
});
