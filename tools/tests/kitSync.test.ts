/**
 * @module
 * `deno task kit:sync` run for real on a copy of the UI package's source: it brings the build in,
 * patches it and leaves the parts made in `src/parts/` as they were (ADR-0686). A folder without
 * the whole build is refused.
 */
import { assertEquals, assertFalse, assertRejects, assertStrictEquals } from "@std/assert";
import { join, toFileUrl } from "@std/path";
import { MADE_PARTS, Nui, withMadeParts } from "@notorious/ui/kit";
import { KIT_FILES, sourceNote, syncKit } from "../kitSync.ts";

const UI_SOURCE = new URL("../../packages/ui/src/", import.meta.url);
const NOW = new Date("2026-12-24T00:00:00Z");

/**
 * Every file of a folder with its text, by name.
 */
async function filesOf(folder: string): Promise<Record<string, string>> {
  const names: string[] = [];
  for await (const entry of Deno.readDir(folder)) if (entry.isFile) names.push(entry.name);
  const out: Record<string, string> = {};
  for (const name of names.sort()) out[name] = await Deno.readTextFile(join(folder, name));
  return out;
}

/**
 * Copies the files of one folder into a new folder.
 */
async function copyFiles(from: URL, to: string): Promise<void> {
  await Deno.mkdir(to, { recursive: true });
  for await (const entry of Deno.readDir(from)) {
    if (entry.isFile) await Deno.copyFile(new URL(entry.name, from), join(to, entry.name));
  }
}

Deno.test("The design system is synced again", async () => {
  const root = await Deno.makeTempDir({ prefix: "notorious-kit-sync-" });
  try {
    // Given parts were added here since the last sync.
    await copyFiles(new URL("parts/", UI_SOURCE), join(root, "src", "parts"));
    const before = await filesOf(join(root, "src", "parts"));
    assertEquals(Object.hasOwn(before, "dockedPanel.tsx"), true);
    const build = join(root, "build");
    await copyFiles(new URL("kit/", UI_SOURCE), build);
    // When the kit is synced.
    const kit = join(root, "src", "kit");
    await syncKit(build, "next", toFileUrl(`${kit}/`), NOW);
    const synced = await filesOf(kit);
    assertEquals(Object.keys(synced), ["SOURCE.md", ...KIT_FILES].sort());
    assertEquals(synced["SOURCE.md"], sourceNote("next", NOW));
    // Then those parts are still there.
    assertEquals(await filesOf(join(root, "src", "parts")), before);
    // And still win where the kit has none.
    assertFalse(/function DockedPanel\b/.test(synced["index.d.ts"] ?? ""));
    const { DockedPanel: _made, ...kitOnly } = Nui;
    const merged = withMadeParts(kitOnly, MADE_PARTS);
    assertStrictEquals(merged.DockedPanel, MADE_PARTS.DockedPanel);
    assertStrictEquals(merged.Button, Nui.Button);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("syncKit: a folder that lacks a file of the build is refused", async () => {
  const root = await Deno.makeTempDir({ prefix: "notorious-kit-sync-" });
  try {
    await assertRejects(
      () => syncKit(root, "next", toFileUrl(`${join(root, "kit")}/`), NOW),
      Deno.errors.NotFound,
    );
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
