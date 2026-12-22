/**
 * @module
 *
 * Tests of the `file-names` style rule (ADR-0043): camelCase files and folders as in the
 * monaco-editor source, roles as dotted suffixes, package folders named after their packages,
 * and hostile names.
 */
import { assert, assertEquals } from "@std/assert";
import { camelCase, checkFileName, namesAreChecked } from "../style/fileNames.ts";
import { checkRepository, REPOSITORY_ROOT } from "../style/main.ts";
import { assertFasterThan } from "#test-kit";

/**
 * How many `file-names` findings a path has.
 */
function findings(path: string): number {
  return checkFileName(path).filter((violation) => violation.rule === "file-names").length;
}

Deno.test("file names: camelCase files, folders and dotted roles pass", () => {
  for (
    const path of [
      "packages/core/src/pageBridge.ts",
      "packages/collaboration-server/src/boardActor.ts",
      "packages/app/src/blocks/note/noteCard.tsx",
      "packages/vault/src/vault.worker.ts",
      "packages/vault/tests/textModel.test.ts",
      "storybook/stories/button.stories.tsx",
      "packages/model/src/types.d.ts",
      "module.ts",
      "tools/style/main.ts",
      ".storybook/main.ts",
    ]
  ) {
    assertEquals(checkFileName(path), [], path);
  }
});

Deno.test("file names: underscores, hyphens and capitals in files are found with a fix", () => {
  const [finding] = checkFileName("packages/core/src/page_bridge.ts");
  assertEquals(finding?.rule, "file-names");
  assertEquals(finding?.line, 0);
  assert(finding?.message.includes("pageBridge.ts"), finding?.message);
  assert(checkFileName("tools/tests/style_test.ts")[0]?.message.includes("style.test.ts"));
  assertEquals(findings("packages/app/src/kit-cards.tsx"), 1);
  assertEquals(findings("packages/app/src/KitCards.tsx"), 1);
  assertEquals(findings("packages/app/src/board_view.stories.tsx"), 1);
});

Deno.test("file names: folders are camelCase except a package's own folder", () => {
  assertEquals(findings("packages/collaboration-server/src/actor.ts"), 0);
  assertEquals(findings("packages/core/src/appCore.ts"), 0);
  assertEquals(findings("packages/app/src/block_modules/note.ts"), 1);
  assertEquals(findings("packages/app/src/block-modules/note.ts"), 1);
  assertEquals(findings("packages/app/collaboration-server/actor.ts"), 1);
  assertEquals(findings("tools/some-tool/main.ts"), 1);
  assertEquals(findings("packages/Collaboration/main.ts"), 1);
});

Deno.test("file names: camelCase spells every old name the way the rename will", () => {
  assertEquals(camelCase("page_bridge"), "pageBridge");
  assertEquals(camelCase("page_bridge_test"), "pageBridge.test");
  assertEquals(camelCase("kit-cards"), "kitCards");
  assertEquals(camelCase("KitCards"), "kitCards");
  assertEquals(camelCase("__private__name"), "privateName");
  assertEquals(camelCase("board_view.stories"), "boardView.stories");
  assertEquals(camelCase("already"), "already");
  assertEquals(camelCase(""), "");
});

Deno.test("file names: every TypeScript file is checked, other kinds are not", () => {
  assert(namesAreChecked("packages/app/src/new_file.ts"));
  assert(namesAreChecked("packages/app/src/new_file.tsx"));
  assert(namesAreChecked("packages/core/src/pageBridge.ts"));
  assert(!namesAreChecked("docs/adr/0043-monaco-style-file-names.md"));
  assert(!namesAreChecked("deno.json"));
  assert(!namesAreChecked("packages/model/tests/golden/board_markdown.txt"));
});

Deno.test("file names adversarial: prototype words, look-alikes and hidden characters", () => {
  assertEquals(findings("tools/constructor.ts"), 0);
  assertEquals(findings("tools/toString.ts"), 0);
  assertEquals(findings("tools/__proto__.ts"), 1);
  assertEquals(findings("tools/hasOwnProperty_x.ts"), 1);
  // A Cyrillic "а" looks like a Latin "a" and is refused.
  assertEquals(findings("tools/pаgeBridge.ts"), 1);
  assertEquals(findings("tools/page​Bridge.ts"), 1);
  assertEquals(findings("tools/page‮Bridge.ts"), 1);
  assertEquals(findings("tools/<script>.ts"), 1);
  assertEquals(findings("tools/page bridge.ts"), 1);
  assertEquals(findings("tools/1page.ts"), 1);
  assertEquals(findings(".ts"), 0);
  assertEquals(findings(""), 0);
  assertEquals(findings("tools/../x_y.ts"), 1);
  assertEquals(Object.getOwnPropertyNames(Object.prototype).includes("pageBridge"), false);
});

Deno.test("file names adversarial: a very long path is answered quickly", () => {
  const folder = "a".repeat(10_000);
  const path = `${Array.from({ length: 1_000 }, () => folder).join("/")}/x_${
    "y".repeat(10_000)
  }.ts`;
  const started = performance.now();
  assertEquals(findings(path), 1);
  assertFasterThan(performance.now() - started, 500, "the time limit");
});

Deno.test("file names: the repository passes the rule today", async () => {
  const found = (await checkRepository(REPOSITORY_ROOT)).filter((violation) =>
    violation.rule === "file-names"
  );
  assertEquals(found, []);
});
