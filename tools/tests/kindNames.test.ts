import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { findKindNames, inKindNameScope } from "../kindNames.ts";
import { kindNameViolations } from "../boundaries.ts";
import { fromFileUrl } from "@std/path";

/**
 * The lines the rule reports in `source`.
 */
function linesOf(source: readonly string[]): number[] {
  return findKindNames("packages/app/src/x.ts", source.join("\n")).map((finding) => finding.line);
}

Deno.test("kind names: comparisons, case labels and lists of kinds are refused", () => {
  assertEquals(
    linesOf([
      'if (block.kind === "frame") draw();',
      "const card = kind !== 'note';",
      'const flipped = "sticky" === kind;',
      'switch (kind) { case "sticky": break; }',
      'const kinds = ["note", "sticky"];',
      'const set = new Set(["frame", "note"] as const);',
      "const multi = [",
      '  "note",',
      '  "frame",',
      "];",
    ]),
    [1, 2, 3, 4, 5, 6, 7],
  );
});

Deno.test("kind names: a constant holding a kind's name is followed to its comparisons (#100)", () => {
  assertEquals(
    linesOf([
      'const FRAME = "frame";',
      "if (block.kind === FRAME) draw();",
      "const other = FRAME !== kind;",
      "switch (kind) { case FRAME: break; }",
      'const $note: string = "note" as const;',
      "if (kind === $note) run();",
      // A constant of other text, or the kind's name in a template, decides nothing.
      'const ICON = "note-icon";',
      "if (kind === ICON) run();",
      "const label = `${kind}-card`;",
      "const word = `frame`.length;",
      // Another constant's name that starts the same is not this one.
      "if (kind === FRAMED) run();",
      "if (shape.FRAME === kind) run();",
      // A file format's own word that happens to be a kind's name is no block kind.
      'const CANVAS_GROUP = "group";',
      "const frame = node.type === CANVAS_GROUP;",
      "switch (node.type) { case CANVAS_GROUP: break; }",
      "if (blockKind === CANVAS_GROUP) run();",
    ]),
    [2, 3, 4, 6, 16],
  );
});

Deno.test("kind names: the words elsewhere are not refused", () => {
  assertEquals(
    linesOf([
      '// block.kind === "frame" in a comment',
      '/* case "note": in a block comment */',
      'const icon = "note";',
      'const sentence = "a frame === a note";',
      'const rows = [["frame-trip", "frame", 1], ["n", "note", 2]];',
      'const one = ["note", 1, "frame-trip"];',
      'add("note", point);',
      'const field = record["note"];',
      'const kind = roll < 0.1 ? "frame" : "note";',
      'const pattern = /"note"|"frame"/;',
      'const looksAlike = kind === "nоte";',
      'const other = kind === "notes";',
      'const fields = ["shape", "startCap", "stroke", "width"] as const;',
    ]),
    [],
  );
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(linesOf([`if (kind === "${word}") run();`]), [], word);
  }
});

Deno.test("kind names: the rule reads code outside the kinds' modules, tests and stories", () => {
  // First the files the rule reads, then those it leaves out.
  for (
    const path of [
      "packages/app/src/boardScreen.tsx",
      "packages/canvas/src/scene/boardScene.ts",
      "packages/core/src/boardView.ts",
      "storybook/harness/fakeBoard/fakeBoard.ts",
    ]
  ) {
    assertEquals(inKindNameScope(path), true, path);
  }
  for (
    const path of [
      "packages/app/src/blocks/note/view.ts",
      "packages/canvas/src/blocks/note.ts",
      "packages/model/src/blocks/registry.ts",
      "packages/protocol/src/collaboration.ts",
      "packages/ui/src/kit/bundle.js",
      "packages/app/tests/edits.test.ts",
      "packages/canvas/stories/board.stories.tsx",
      "storybook/tests/fakeBoard.test.ts",
      "tools/kindNames.ts",
      "apps/desktop/tests/agents.test.ts",
    ]
  ) {
    assertEquals(inKindNameScope(path), false, path);
  }
});

Deno.test("kind names: the real workspace names no kind outside the kinds' modules", async () => {
  const root = fromFileUrl(new URL("../..", import.meta.url));
  assertEquals(await kindNameViolations(root), []);
});
