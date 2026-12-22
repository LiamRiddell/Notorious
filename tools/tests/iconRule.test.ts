/**
 * @module
 * The icon rule (ADR-0473): shipped source draws icons only through the adapter, at one of five
 * named sizes and the set's one weight. The scan runs over every source file of the packages,
 * the apps and the storybook harness, and its own cases show what it finds and what it leaves.
 */
import { assert, assertEquals } from "@std/assert";
import { fromFileUrl, join, relative } from "@std/path";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  DRAWING_TABLE_READERS,
  findIconViolations,
  ICON_SIZE_NAMES,
  NOT_ICON_DRAWINGS,
  SCALED_WITH_THEIR_BLOCK,
  withoutComments,
} from "../iconRule.ts";
import { ICON_SIZES } from "../../packages/ui/module.ts";

const ROOT = new URL("../../", import.meta.url);
const ROOT_PATH = fromFileUrl(ROOT);

/**
 * Folders whose files are never shipped source: dependencies, build output, the kit's build and
 * the base library's files, which the sync tool rewrites, and tests and fixtures.
 */
const SKIPPED = new Set(["node_modules", "dist", ".git", "kit", "fixtures", "generated", "tests"]);

/**
 * Every `.ts` and `.tsx` file under `folder`, as paths relative to the workspace root.
 */
async function sources(folder: string): Promise<string[]> {
  const found: string[] = [];
  async function walk(path: string): Promise<void> {
    for await (const entry of Deno.readDir(path)) {
      if (SKIPPED.has(entry.name)) continue;
      const child = join(path, entry.name);
      if (entry.isDirectory) await walk(child);
      else if (/\.(ts|tsx)$/.test(entry.name) && !/\.(test|stories)\.tsx?$/.test(entry.name)) {
        found.push(relative(ROOT_PATH, child));
      }
    }
  }
  await walk(join(ROOT_PATH, folder));
  return found.map((path) => path.replaceAll("\\", "/"));
}

Deno.test("icon rule: no shipped source breaks it", async () => {
  const findings: string[] = [];
  for (const folder of ["packages", "apps", "storybook"]) {
    for (const file of await sources(folder)) {
      const text = await Deno.readTextFile(new URL(file, ROOT));
      for (const finding of findIconViolations(file, text)) {
        findings.push(`${finding.file}:${finding.line} ${finding.rule}: ${finding.message}`);
      }
    }
  }
  assertEquals(findings, []);
});

Deno.test("icon rule: every excused file exists and still needs its excuse", async () => {
  for (const file of Object.keys(NOT_ICON_DRAWINGS)) {
    const text = await Deno.readTextFile(new URL(file, ROOT));
    assert(/<svg[\s>]/.test(text), `${file} no longer writes an svg; remove it from the list`);
  }
  for (const file of Object.keys(SCALED_WITH_THEIR_BLOCK)) {
    await Deno.stat(new URL(file, ROOT));
  }
  for (const file of Object.keys(DRAWING_TABLE_READERS)) {
    await Deno.stat(new URL(file, ROOT));
  }
});

Deno.test("icon rule: the five size names are the icon tokens", () => {
  assertEquals([...ICON_SIZE_NAMES], Object.keys(ICON_SIZES));
});

Deno.test("icon rule: another icon library is found, however it is imported", () => {
  for (
    const line of [
      'import { XIcon } from "lucide-react";',
      "import { X } from 'lucide-react'",
      'const icons = await import("@phosphor-icons/react");',
      'import Icon from "@mui/icons-material/Add";',
    ]
  ) {
    assertEquals(findIconViolations("packages/app/src/a.tsx", line).map((each) => each.rule), [
      "other-library",
    ]);
  }
  assertEquals(findIconViolations("packages/app/src/a.ts", 'import { a } from "@std/path";'), []);
});

Deno.test("icon rule: a hand-written svg is found unless its file is excused", () => {
  const source = 'export const a = <svg viewBox="0 0 24 24"><path d="M0 0" /></svg>;';
  assertEquals(findIconViolations("packages/app/src/a.tsx", source).map((each) => each.rule), [
    "hand-drawn-svg",
  ]);
  assertEquals(findIconViolations("packages/ui/src/brand.ts", source), []);
  assertEquals(
    findIconViolations("packages/app/src/a.ts", 'const text = `<svg width="1"></svg>`;').length,
    1,
  );
});

Deno.test("icon rule: an icon names its size, from the five, and takes no weight", () => {
  const file = "packages/app/src/a.tsx";
  const rules = (source: string) => findIconViolations(file, source).map((each) => each.rule);
  assertEquals(rules('<Nui.Icon name="check" size="sm" />'), []);
  assertEquals(rules('<Nui.Icon name="check" size={"xl"} />'), []);
  assertEquals(rules('<Nui.Icon name="check" />'), ["raw-icon-size"]);
  assertEquals(rules('<Nui.Icon name="check" size={16} />'), ["raw-icon-size"]);
  assertEquals(rules('<Nui.Icon name="check" size="16" />'), ["raw-icon-size"]);
  assertEquals(rules('<Nui.Icon name="check" size="huge" />'), ["raw-icon-size"]);
  assertEquals(rules('<Nui.Icon name="check" size={wide ? "sm" : "md"} />'), ["raw-icon-size"]);
  assertEquals(rules('<Icon name="check" size="sm" weight="bold" />'), ["icon-weight"]);
  assertEquals(rules('<Nui.Icon name={a > b ? "x" : "y"} size="sm" />'), []);
  assertEquals(rules('<Nui.IconButton icon="check" size="icon-sm" />'), []);
  assertEquals(
    findIconViolations(
      "packages/plugin-frames/src/frameCard.tsx",
      '<Nui.Icon name="x" size={n} />',
    ),
    [],
  );
});

Deno.test("icon rule: the drawing table is read only where the adapter's readers are", () => {
  const source = 'import { iconPath } from "@notorious/ui";\nconst d = iconPath("check");';
  assertEquals(findIconViolations("packages/app/src/a.ts", source).map((each) => each.rule), [
    "drawing-table",
    "drawing-table",
  ]);
  assertEquals(findIconViolations("packages/app/src/blocks/note/picture.ts", source), []);
  assertEquals(findIconViolations("packages/app/src/a.ts", "const iconPaths = {};"), []);
});

Deno.test("icon rule: a comment never counts, and line numbers stay true", () => {
  const source =
    '// <svg> from "lucide-react"\n/* iconPath\n */\nconst a = 1;\n<Nui.Icon name="x" />';
  const found = findIconViolations("packages/app/src/a.tsx", source);
  assertEquals(found.map((each) => [each.rule, each.line]), [["raw-icon-size", 5]]);
  assertEquals(withoutComments("a // b\nc").split("\n").length, 2);
  assertEquals(withoutComments('const url = "http://x";'), 'const url = "http://x";');
});

Deno.test("icon rule: hostile text is read as text, never run or trusted", async () => {
  await expectPrototypeUntouched(() => {
    for (const edge of [...TEXT_EDGES, ...PROTOTYPE_WORDS, "<Nui.Icon", "<svg", "{".repeat(5000)]) {
      findIconViolations("packages/app/src/a.tsx", edge);
      findIconViolations(edge, "<Nui.Icon size={1} />");
    }
  });
  // A file named like an inherited property is not on any list of excused files.
  assertEquals(findIconViolations("constructor", "").length, 0);
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(findIconViolations(word, "<Nui.Icon size={1} />").length, 1, word);
  }
});
