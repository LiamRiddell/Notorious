/**
 * @module
 * One row of the keyboard shortcuts sheet (shortcutsSheet.tsx, design specification 4.20.3,
 * #1736): its name in `text-small`, where it works in `text-caption`, its keys at the end, "Changed"
 * in `text-caption` on a row the person rebound and on no other, "Off" for single keys while they
 * are off, and a hostile title or key drawn as text and never as markup.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { PROTOTYPE_WORDS } from "#test-kit";
import { ShortcutLine } from "../src/shortcutsSheet.tsx";
import type { SheetRow } from "../src/keyboard/shortcutSheet.ts";
import { WithMessages } from "../src/withMessages.tsx";

const UNDO: SheetRow = {
  id: "board.history.undo:Undo",
  title: "Undo",
  category: "Edit",
  keys: [{ label: "Ctrl Z", single: false }],
  contexts: ["board", "selection"],
};

/**
 * A row drawn as the sheet draws it, once its messages are in.
 */
function drawn(row: SheetRow, singleKeys = true): string {
  return renderToStaticMarkup(
    <WithMessages slice="shortcuts">
      <ul>
        <ShortcutLine
          row={row}
          used={false}
          singleKeys={singleKeys}
          platform="windows"
          layout={null}
        />
      </ul>
    </WithMessages>,
  );
}

Deno.test("shortcut line: the name is text-small, the places text-caption, and nothing says Changed", () => {
  const markup = drawn(UNDO);
  assertStringIncludes(markup, 'class="truncate text-small"');
  assertStringIncludes(markup, "text-caption");
  assertStringIncludes(markup, "On the board, with a selection");
  assert(!markup.includes("Changed"));
  assert(!markup.includes("data-shortcut-changed"));
});

Deno.test("shortcut line: a rebound row says Changed in text-caption before its keys", () => {
  const markup = drawn({
    ...UNDO,
    keys: [{ label: "Ctrl Shift K", single: false }],
    changed: true,
  });
  assertStringIncludes(
    markup,
    '<span class="text-caption text-muted-foreground" data-shortcut-changed="">Changed</span>',
  );
  assert(markup.indexOf("Changed") < markup.indexOf("Shift"), "the mark leads the keys");
  assertEquals(markup.split("Changed").length - 1, 1);
});

Deno.test("shortcut line: a single key reads Off while single keys are off, a modified one stays", () => {
  const single: SheetRow = {
    ...UNDO,
    keys: [{ label: "G", single: true }, { label: "Ctrl G", single: false }],
  };
  const off = drawn(single, false);
  assertStringIncludes(off, ">Off<");
  assertStringIncludes(off, "Ctrl");
  assert(!drawn(single, true).includes(">Off<"));
});

Deno.test("shortcut line: script-shaped and prototype titles and keys are text, never markup", () => {
  for (
    const hostile of ["<img src=x onerror=alert(1)>", "</li><script>1</script>", ...PROTOTYPE_WORDS]
  ) {
    const markup = drawn({
      ...UNDO,
      title: hostile,
      keys: [{ label: hostile, single: false }],
      changed: true,
    });
    assert(!markup.includes("<img"), hostile);
    assert(!markup.includes("<script"), hostile);
    assertEquals(markup.split("<li").length - 1, 1, hostile);
  }
});
