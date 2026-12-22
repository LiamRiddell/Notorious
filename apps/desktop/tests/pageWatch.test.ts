/**
 * @module
 * Tests for the folder `deno task dev` names in NOTORIOUS_PAGE_WATCH: only an absolute path to
 * an existing folder is watched, the page is read from that folder, and a folder that cannot
 * be watched leaves the app running with the page it has instead of stopping it.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join, toFileUrl } from "@std/path";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { PAGE_DEVELOPMENT_META } from "@notorious/protocol";
import { PAGE_FILE_NAMES, readPageAssetsIn } from "../ui/appPage.ts";
import { openPageSource, PageSource, watchedPageFolder } from "../ui/pageSource.ts";

/**
 * A temporary folder holding a bundle, removed after `body` runs.
 */
async function withBundle(body: (folder: string) => Promise<void>): Promise<void> {
  const folder = await Deno.makeTempDir({ prefix: "notorious-watch-" });
  await Deno.writeTextFile(join(folder, PAGE_FILE_NAMES.script), "console.log(1)");
  await Deno.writeTextFile(join(folder, PAGE_FILE_NAMES.second), "console.log('second')");
  await Deno.writeTextFile(join(folder, PAGE_FILE_NAMES.styles), "body{}");
  await Deno.writeTextFile(join(folder, PAGE_FILE_NAMES.ready), "1");
  try {
    await body(folder);
  } finally {
    await Deno.remove(folder, { recursive: true });
  }
}

Deno.test("page watch: an absolute path to a folder is the folder watched", async () => {
  await withBundle(async (folder) => {
    assertEquals(watchedPageFolder(folder), folder);
    // A trailing separator, as `deno task dev` gives it, names the same folder.
    assertEquals(watchedPageFolder(folder + "/")?.replace(/[\\/]$/, ""), folder);
    await Promise.resolve();
  });
});

Deno.test("page watch: anything but an absolute path to a folder watches nothing", async () => {
  await withBundle(async (folder) => {
    const values = [
      undefined,
      "",
      "1",
      "0",
      "true",
      "apps/desktop/ui/generated",
      "../generated",
      join(folder, "missing"),
      join(folder, PAGE_FILE_NAMES.script),
      folder + "\0",
      "C:" + "\\a".repeat(3_000),
      "<script>alert(1)</script>",
    ];
    for (const value of values) assertEquals(watchedPageFolder(value), null, String(value));
    for (const word of PROTOTYPE_WORDS) {
      await expectPrototypeUntouched(() => assertEquals(watchedPageFolder(word), null));
    }
  });
});

Deno.test("page watch: the page is read from the folder named, and watched there", async () => {
  await withBundle(async (folder) => {
    const { fonts, faces, ...assets } = await readPageAssetsIn(folder);
    assertEquals(assets, {
      script: "console.log(1)",
      second: "console.log('second')",
      styles: "body{}",
    });
    // The fonts' manifests are the build's own, not the bundle folder's (ADR-0261, ADR-0263).
    assert(fonts !== undefined && fonts.startsWith('{"version":1'));
    assert(faces !== undefined && faces.includes('"inter-latin"'));
    const { source, watching } = await openPageSource(folder);
    try {
      assert(watching);
      assert(source.html.includes("console.log(1)"));
      // `deno task dev`'s page keeps the reload keys (ADR-0314).
      assert(source.html.includes(`<meta name="${PAGE_DEVELOPMENT_META}" content="">`));
      const before = source.build;
      await Deno.writeTextFile(join(folder, PAGE_FILE_NAMES.script), "console.log(2)");
      assert(await source.refresh());
      assert(source.html.includes("console.log(2)"));
      assert(source.build !== before);
    } finally {
      await source.close();
    }
  });
});

Deno.test("page watch: a folder with no bundle says how to make one", async () => {
  const folder = await Deno.makeTempDir({ prefix: "notorious-watch-empty-" });
  try {
    await assertRejects(() => readPageAssetsIn(folder), Error, "deno task bundle");
  } finally {
    await Deno.remove(folder, { recursive: true });
  }
});

Deno.test("page watch: a folder that cannot be watched leaves the page served now", async () => {
  await withBundle(async (folder) => {
    const source = await PageSource.open({ read: () => readPageAssetsIn(folder) });
    try {
      // The folder of a build's own files does not exist on disk; watching it fails quietly.
      const gone = toFileUrl(join(folder, "missing", PAGE_FILE_NAMES.ready));
      assertEquals(source.watch(gone), false);
      assert(source.html.includes("console.log(1)"));
      // A later watch of a real folder still works, and watching twice changes nothing.
      assert(source.watch(toFileUrl(join(folder, PAGE_FILE_NAMES.ready))));
      assert(source.watch(toFileUrl(join(folder, PAGE_FILE_NAMES.ready))));
    } finally {
      await source.close();
    }
  });
});
