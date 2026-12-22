/**
 * @module
 * A note's Total on its card (ADR-0165, `shownTotal` in `noteRows.ts` and `card.tsx`): the line
 * the person labeled `Total:` wins, else the Total the note's Solve worker worked out, on the
 * Total strip and on a collapsed note's header in place of its last result. Boundary: no Total,
 * a blank one, a text note. Hostile: markup and prototype words as a Total, which are its text.
 */
import { NO_STYLE } from "@notorious/model/blocks";
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import type { LineResult, SceneBlock } from "@notorious/canvas";
import { NoteCard } from "../src/blocks/note/card.tsx";
import { noteRows, shownTotal } from "../src/blocks/note/noteRows.ts";

/**
 * A note reading `text`, collapsed or not.
 */
function note(text: string, collapsed = false): SceneBlock {
  return {
    id: "n1",
    kind: "note",
    x: 0,
    y: 0,
    w: 320,
    h: 120,
    title: "Walks",
    text,
    parent: null,
    collapsed,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
  };
}

/**
 * The results of `2 km` and `300 m`.
 */
const WALKS: readonly LineResult[] = [
  { line: 0, text: "2.00 km", error: false },
  { line: 1, text: "300.00 m", error: false },
];

/**
 * The text of the card's Total value, or null when it shows none.
 */
function totalOn(html: string): string | null {
  return /class="[^"]*nui-note__total-value[^"]*"[^>]*>([^<]*)</.exec(html)?.[1] ?? null;
}

Deno.test("note total: the labeled line wins, else the Total Solve worked out", () => {
  const worked = noteRows("2 km\n300 m", WALKS);
  assertEquals(shownTotal(worked, "2.30 km"), "2.30 km");
  assertEquals(shownTotal(worked, undefined), undefined);
  const labeled = noteRows("2 km\nTotal: 5 km", [
    { line: 0, text: "2.00 km", error: false },
    { line: 1, text: "5.00 km", error: false },
  ]);
  assertEquals(shownTotal(labeled, "2.30 km"), "5.00 km", "the person's own Total wins");
});

Deno.test("note total: boundary: a blank Total and a text note show none", () => {
  const worked = noteRows("2 km\n300 m", WALKS);
  assertEquals(shownTotal(worked, ""), undefined);
  assertEquals(shownTotal(worked, "   "), undefined);
  // A note Solve worked nothing out for is a text note, which has no Total strip.
  assertEquals(shownTotal(noteRows("Pack the passport", []), "2.30 km"), undefined);
});

Deno.test("note total: the card shows the worked out Total on its strip", () => {
  const html = renderToStaticMarkup(
    <NoteCard block={note("2 km\n300 m")} results={WALKS} total="2.30 km" />,
  );
  assertEquals(totalOn(html), "2.30 km");
  assertEquals(
    totalOn(renderToStaticMarkup(<NoteCard block={note("2 km\n300 m")} results={WALKS} />)),
    null,
    "no Total, no strip",
  );
});

Deno.test("note total: collapsed, the header shows the Total, not the last result", () => {
  const html = renderToStaticMarkup(
    <NoteCard block={note("2 km\n300 m", true)} results={WALKS} total="2.30 km" />,
  );
  assertStringIncludes(html, "2.30 km");
  assert(!html.includes("300.00 m"), "the last result gives way to the Total");
  const plain = renderToStaticMarkup(
    <NoteCard block={note("2 km\n300 m", true)} results={WALKS} />,
  );
  assertStringIncludes(plain, "300.00 m", "with no Total, the last result as before");
});

Deno.test("note total: hostile: markup and prototype words are a Total's text", async () => {
  const markup = renderToStaticMarkup(
    <NoteCard block={note("2 km\n300 m")} results={WALKS} total="<img src=x onerror=alert(1)>" />,
  );
  assertStringIncludes(markup, "&lt;img src=x onerror=alert(1)&gt;");
  assert(!markup.includes("<img src=x"));
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const html = renderToStaticMarkup(
        <NoteCard block={note("2 km\n300 m")} results={WALKS} total={word} />,
      );
      assertEquals(totalOn(html), word.replaceAll("&", "&amp;"), word);
    }
  });
});
