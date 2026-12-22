/**
 * @module
 * The select rule (#3005): shipped source renders the kit's Select only with its open state and
 * its click wired, so its list can open. The scan runs over every source file of the packages, the
 * apps and the storybook harness, and its own cases show what it finds and what it leaves.
 */
import { assert, assertEquals } from "@std/assert";
import { fromFileUrl, join, relative } from "@std/path";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { findSelectViolations, selectCount } from "../selectRule.ts";

const ROOT = new URL("../../", import.meta.url);
const ROOT_PATH = fromFileUrl(ROOT);

/**
 * Folders whose files are never shipped source.
 */
const SKIPPED = new Set([
  "node_modules",
  "dist",
  ".git",
  "kit",
  "fixtures",
  "generated",
  "tests",
  "stories",
]);

/**
 * Every `.tsx` file under `folder` that is not a test or a story, relative to the workspace root.
 */
async function sources(folder: string): Promise<string[]> {
  const found: string[] = [];
  async function walk(path: string): Promise<void> {
    for await (const entry of Deno.readDir(path)) {
      if (SKIPPED.has(entry.name)) continue;
      const child = join(path, entry.name);
      if (entry.isDirectory) await walk(child);
      else if (/\.tsx$/.test(entry.name) && !/\.(test|stories)\.tsx$/.test(entry.name)) {
        found.push(relative(ROOT_PATH, child).replaceAll("\\", "/"));
      }
    }
  }
  await walk(join(ROOT_PATH, folder));
  return found;
}

Deno.test("select rule: every kit Select in shipped source can open", async () => {
  const findings: string[] = [];
  let seen = 0;
  for (const folder of ["packages", "apps", "storybook"]) {
    for (const file of await sources(folder)) {
      const text = await Deno.readTextFile(new URL(file, ROOT));
      seen += selectCount(text);
      for (const found of findSelectViolations(file, text)) {
        findings.push(`${found.file}:${found.line} ${found.message}`);
      }
    }
  }
  assertEquals(findings, []);
  // The scan saw the Selects there are (the wrapper's and the library picker's at least), so a walk
  // that finds no files cannot pass for a clean tree.
  assert(seen >= 2, `only ${seen} Selects seen`);
});

Deno.test("select rule: a Select with open and onClick passes, one without either is found", () => {
  const good = `<Nui.Select open={open} onClick={() => setOpen(!open)} options={a} />`;
  assertEquals(findSelectViolations("a.tsx", good), []);
  const none = `<Nui.Select label="x" options={a} onValueChange={(v) => go(v)} />`;
  assertEquals(findSelectViolations("a.tsx", none).length, 1);
  assertEquals(findSelectViolations("a.tsx", `<Nui.Select open={open} options={a} />`).length, 1);
  assertEquals(findSelectViolations("a.tsx", `<Select onClick={f} options={a} />`).length, 1);
  // Two Selects in one file, the second broken, on its own line.
  const two = `${good}\n<Nui.Select\n  label="y"\n/>`;
  assertEquals(findSelectViolations("a.tsx", two).map((found) => found.line), [2]);
});

Deno.test("select rule: an arrow function in an attribute does not end the tag, and comments are not tags", () => {
  const arrow = `<Nui.Select open={o} onClick={() => { if (a > b) toggle(); }} options={x} />`;
  assertEquals(findSelectViolations("a.tsx", arrow), []);
  assertEquals(findSelectViolations("a.tsx", `// <Nui.Select label="x" />\nconst a = 1;`), []);
  assertEquals(findSelectViolations("a.tsx", `/* <Select /> */`), []);
  // Another component whose name starts with Select is not the kit's Select.
  assertEquals(findSelectViolations("a.tsx", `<SelectedRow label="x" />`), []);
});

Deno.test("hostile: hostile text and prototype words are no Select and cost no time", async () => {
  await expectPrototypeUntouched(() => {
    for (const edge of [...TEXT_EDGES, ...PROTOTYPE_WORDS, "<Nui.Select", "{".repeat(5000)]) {
      findSelectViolations("packages/app/src/a.tsx", edge);
      findSelectViolations(edge, "<Nui.Select open={1} onClick={2} />");
    }
  });
  // A Select whose attributes are named like inherited properties is read as text.
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(
      findSelectViolations("a.tsx", `<Nui.Select open={${word}} onClick={${word}} />`),
      [],
    );
  }
  const long = "<Nui.Select ".repeat(5_000);
  const started = performance.now();
  findSelectViolations("long.tsx", long);
  assertFasterThan(performance.now() - started, 5_000, "a long unclosed tag is read in a pass");
});

Deno.test("select rule: look-alike attributes do not count, and a plainly false open is no open", () => {
  // `data-open` is another attribute; an onClick in a child or a string is another element's.
  assertEquals(findSelectViolations("a.tsx", `<Nui.Select data-open={x} onClick={f} />`).length, 1);
  assertEquals(
    findSelectViolations("a.tsx", `<Nui.Select open={o} icon={<b onClick={f} />} />`).length,
    1,
  );
  assertEquals(
    findSelectViolations("a.tsx", `<Nui.Select open={o} title="onClick={f}" />`).length,
    1,
  );
  // A closed Select that is never opened is no wiring.
  assertEquals(findSelectViolations("a.tsx", `<Nui.Select open={false} onClick={f} />`).length, 1);
  // A string holding a brace does not let the tag borrow a later element's attributes.
  const borrowed = `<Nui.Select label="{" /><Nui.Select open={o} onClick={f} />`;
  assertEquals(findSelectViolations("a.tsx", borrowed).length, 1);
  assertEquals(selectCount(borrowed), 2);
  assertEquals(selectCount("const a = 1;"), 0);
});
