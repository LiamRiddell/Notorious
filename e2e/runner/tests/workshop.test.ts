/**
 * @module
 * The builder's checkout (#4171): it holds what the repository's commands read and only the
 * packages it has, links the installed packages, runs a command in itself and says how it ended,
 * and writing or removing in it never reaches the real checkout.
 */
import {
  assert,
  assertEquals,
  assertFalse,
  assertRejects,
  assertStringIncludes,
} from "@std/assert";
import { join } from "@std/path";
import { PROTOTYPE_WORDS, removeWithRetry } from "#test-kit";
import { ROOT } from "../load.ts";
import { copyFolder, namesIn, Workshop } from "../workshop.ts";

/**
 * Runs `body` with a new temporary folder, removed after.
 */
async function withFolder(body: (folder: string) => Promise<void>): Promise<void> {
  const folder = await Deno.makeTempDir({ prefix: "notorious-workshop-" });
  try {
    await body(folder);
  } finally {
    await removeWithRetry(folder);
  }
}

Deno.test("namesIn: the names of an object, and none of anything else", () => {
  assertEquals(namesIn('{"a.ts": 1, "b.ts": {}}'), ["a.ts", "b.ts"]);
  for (const other of ["[]", '["a"]', "null", "1", '"a"', "{}"]) assertEquals(namesIn(other), []);
});

Deno.test("namesIn: hostile: a prototype word is a name like any other", () => {
  for (const word of PROTOTYPE_WORDS) assertEquals(namesIn(`{"${word}": 1}`), [word]);
});

Deno.test("copyFolder: every file at every depth, without the installed packages", async () => {
  await withFolder(async (folder) => {
    const from = join(folder, "from");
    await Deno.mkdir(join(from, "deep", "node_modules"), { recursive: true });
    await Deno.writeTextFile(join(from, "a.txt"), "a");
    await Deno.writeTextFile(join(from, "deep", "b.txt"), "b");
    await Deno.writeTextFile(join(from, "deep", "node_modules", "c.txt"), "c");
    const to = join(folder, "new", "to");
    await copyFolder(from, to);
    assertEquals(await Deno.readTextFile(join(to, "a.txt")), "a");
    assertEquals(await Deno.readTextFile(join(to, "deep", "b.txt")), "b");
    await assertRejects(() => Deno.stat(join(to, "deep", "node_modules")), Deno.errors.NotFound);
    await assertRejects(() => copyFolder(join(folder, "gone"), to), Deno.errors.NotFound);
  });
});

Deno.test("Workshop: a builder reads, writes and runs in a checkout of their own", async () => {
  await withFolder(async (folder) => {
    const file = "packages/ui/src/parts/onlyInTheWorkshop.ts";
    const also = "packages/plugin-frames/src/framesPanel.tsx";
    const workshop = await Workshop.open(join(folder, "checkout"), [also]);
    assert(workshop.drawing.includes("app"));
    assert(workshop.drawing.includes("plugin-frames"));
    assertFalse(workshop.drawing.includes("ui"));
    assertEquals(await workshop.reads(also), await Deno.readTextFile(join(ROOT, also)));
    assertFalse((await workshop.reads("deno.json")).includes('"./packages/core"'));

    assertFalse(await workshop.holds(file));
    await workshop.writes(file, 'console.log("at work");\n');
    assert(await workshop.holds(file));
    await assertRejects(() => Deno.stat(join(ROOT, file)), Deno.errors.NotFound);
    const ran = await workshop.runs("run", "--no-check", file);
    assert(ran.passed, ran.said);
    assertStringIncludes(ran.said, "at work");

    await workshop.removes(file);
    assertFalse(await workshop.holds(file));
    const failed = await workshop.runs("run", "--no-check", file);
    assertFalse(failed.passed);
    assertStringIncludes(failed.said, "onlyInTheWorkshop.ts");
  });
  // Removing the checkout removed its link, never the installed packages behind it.
  assert((await Deno.stat(join(ROOT, "node_modules", "react"))).isDirectory);
});
