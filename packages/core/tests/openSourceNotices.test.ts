/**
 * The license and the third-party notices a build carries (#1201): `app.notices.read` answers
 * both as the build holds them, and a file that is missing, is a folder, is not text or is too
 * long answers null rather than failing. Hostile: a stray input field, prototype words, bytes
 * that are not UTF-8 and a file that is far too large.
 */
import { assert, assertEquals, assertRejects, assertStringIncludes } from "@std/assert";
import { join, toFileUrl } from "@std/path";
import { PROTOTYPE_WORDS } from "#test-kit";
import { MemoryAppState, newId } from "@notorious/vault";
import { OPEN_SOURCE_NOTICES } from "@notorious/protocol";
import { check } from "@notorious/validation";
import { AppCore } from "../src/appCore.ts";
import { shippedNotices, shippedText } from "../src/openSourceNotices.ts";

/**
 * Runs `body` with a fresh folder, removed afterwards.
 */
async function inFolder(body: (folder: string) => Promise<void>): Promise<void> {
  const folder = await Deno.makeTempDir({ prefix: "notorious-notices-" });
  try {
    await body(folder);
  } finally {
    await Deno.remove(folder, { recursive: true });
  }
}

Deno.test("shippedText: a text file whole, with plain line ends", async () => {
  await inFolder(async (folder) => {
    const file = join(folder, "NOTICE.md");
    await Deno.writeTextFile(file, "# Notices\r\n\r\nMIT\r\n");
    assertEquals(await shippedText(toFileUrl(file)), "# Notices\n\nMIT\n");
    await Deno.writeTextFile(file, "");
    assertEquals(await shippedText(toFileUrl(file)), "");
  });
});

Deno.test("shippedText: missing, a folder, not UTF-8 or too long answers null", async () => {
  await inFolder(async (folder) => {
    assertEquals(await shippedText(toFileUrl(join(folder, "missing.md"))), null);
    assertEquals(await shippedText(toFileUrl(folder)), null);
    const binary = join(folder, "binary");
    await Deno.writeFile(binary, new Uint8Array([0xff, 0xfe, 0x00, 0xc3]));
    assertEquals(await shippedText(toFileUrl(binary)), null);
    // At the limit it is read; one character past it is not, and a file of more than three
    // bytes a character is not read at all.
    const long = join(folder, "long.md");
    await Deno.writeTextFile(long, "x".repeat(10));
    assertEquals(await shippedText(toFileUrl(long), 10), "x".repeat(10));
    assertEquals(await shippedText(toFileUrl(long), 9), null);
    assertEquals(await shippedText(toFileUrl(long), 3), null);
  });
});

Deno.test("shippedNotices: the repository's license and notices, as the build carries them", async () => {
  const shipped = await shippedNotices();
  assertStringIncludes(shipped.license ?? "", "GNU AFFERO GENERAL PUBLIC LICENSE");
  assertStringIncludes(shipped.notices ?? "", "## Typefaces");
  assertStringIncludes(shipped.notices ?? "", "### npm:react@19.2.0");
  assert(check(OPEN_SOURCE_NOTICES, shipped).ok, "the answer reads as the Core API says");
});

Deno.test("shippedNotices: a build without the files answers null for each", async () => {
  await inFolder(async (folder) => {
    const gone = toFileUrl(join(folder, "gone"));
    assertEquals(await shippedNotices(gone, gone), { license: null, notices: null });
  });
});

Deno.test("app.notices.read: answers both, with no vault open, and refuses a stray field", async () => {
  await inFolder(async (root) => {
    const core = await AppCore.start(
      {
        appState: new MemoryAppState(),
        person: "Sam",
        defaultLocation: join(root, "Documents"),
      },
      () => newId(),
    );
    try {
      const answer = await core.runCommand("app.notices.read", {});
      const read = check(OPEN_SOURCE_NOTICES, answer);
      assert(read.ok, "the answer reads as the Core API says");
      assertStringIncludes(read.value.notices ?? "", "## Packages");
      for (const word of [...PROTOTYPE_WORDS, "path"]) {
        await assertRejects(() =>
          core.runCommand("app.notices.read", Object.fromEntries([[word, "x"]]))
        );
      }
    } finally {
      await core.close();
    }
  });
});
