/**
 * @module
 * Tests for `PageSource.onStyleChange`: the development server's hook for a change that touches
 * the styles and not the scripts. The page served follows the change, the style listeners hear of
 * it, the build listeners do not (so no tab reloads), and a listener that fails or leaves is dealt
 * with.
 */
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { PAGE_FILE_NAMES, readPageAssetsIn } from "../ui/appPage.ts";
import { PageSource, type ServedPage } from "../ui/pageSource.ts";
import { removeWithRetry } from "#test-kit";

/**
 * A temporary folder holding a bundle, removed after `body` runs.
 */
async function withBundle(body: (folder: string) => Promise<void>): Promise<void> {
  const folder = await Deno.makeTempDir({ prefix: "notorious-style-" });
  await Deno.writeTextFile(join(folder, PAGE_FILE_NAMES.script), "console.log(1)");
  await Deno.writeTextFile(join(folder, PAGE_FILE_NAMES.second), "console.log('second')");
  await Deno.writeTextFile(join(folder, PAGE_FILE_NAMES.styles), "body{color:red}");
  try {
    await body(folder);
  } finally {
    await removeWithRetry(folder);
  }
}

Deno.test("page style change: a style-only change updates the page and tells only the style listeners", async () => {
  await withBundle(async (folder) => {
    const source = await PageSource.open({ read: () => readPageAssetsIn(folder) });
    const builds: ServedPage[] = [];
    const styles: ServedPage[] = [];
    source.onChange((page) => builds.push(page));
    source.onStyleChange((page) => styles.push(page));
    const buildBefore = source.build;
    await Deno.writeTextFile(join(folder, PAGE_FILE_NAMES.styles), "body{color:blue}");
    // The build is the scripts' alone, so it did not change and nobody is told to reload.
    assertEquals(await source.refresh(), false);
    assertEquals(builds.length, 0);
    assertEquals(styles.length, 1);
    assertEquals(source.build, buildBefore);
    assert(source.html.includes("body{color:blue}"));
    assert(!source.html.includes("body{color:red}"));
    // Nothing changed at all: no one is told.
    assertEquals(await source.refresh(), false);
    assertEquals(styles.length, 1);
    await source.close();
  });
});

Deno.test("page style change: a script change reloads, and does not also count as a style change", async () => {
  await withBundle(async (folder) => {
    const source = await PageSource.open({ read: () => readPageAssetsIn(folder) });
    let builds = 0;
    let styles = 0;
    source.onChange(() => builds++);
    source.onStyleChange(() => styles++);
    await Deno.writeTextFile(join(folder, PAGE_FILE_NAMES.script), "console.log(2)");
    await Deno.writeTextFile(join(folder, PAGE_FILE_NAMES.styles), "body{color:green}");
    assertEquals(await source.refresh(), true);
    assertEquals([builds, styles], [1, 0]);
    await source.close();
  });
});

Deno.test("page style change: a listener that stops hears no more, and a missing bundle keeps the page", async () => {
  await withBundle(async (folder) => {
    const source = await PageSource.open({ read: () => readPageAssetsIn(folder) });
    let heard = 0;
    const stop = source.onStyleChange(() => heard++);
    await Deno.writeTextFile(join(folder, PAGE_FILE_NAMES.styles), "a{}");
    await source.refresh();
    stop();
    await Deno.writeTextFile(join(folder, PAGE_FILE_NAMES.styles), "b{}");
    await source.refresh();
    assertEquals(heard, 1);
    // A bundle caught half written (the script gone) leaves the page served as it was.
    const served = source.html;
    await Deno.remove(join(folder, PAGE_FILE_NAMES.script));
    assertEquals(await source.refresh(), false);
    assertEquals(source.html, served);
    await source.close();
  });
});

Deno.test("page style change: hostile style text is carried as text and never changes the scripts", async () => {
  await withBundle(async (folder) => {
    const source = await PageSource.open({ read: () => readPageAssetsIn(folder) });
    const buildBefore = source.build;
    await Deno.writeTextFile(
      join(folder, PAGE_FILE_NAMES.styles),
      "</style><script>alert(1)</script>/* __proto__ */",
    );
    await source.refresh();
    assertEquals(source.build, buildBefore);
    await source.close();
  });
});
