/**
 * @module
 * The sticky tool's Bulk mode (#655): the flyout's last row, how many stickies what is typed
 * makes (line breaks of every kind, blank lines and space), what the panel says at each count,
 * the call Done runs, the color and size taken from the sticky slot's last choice, and the panel
 * as it is drawn. Boundary: nothing, one line, exactly 5,000 lines and 5,001. Hostile: markup and
 * look-alike characters typed, prototype words as the slot's choice, a million characters
 * counted inside a keystroke's budget.
 */
import "#sticky-page";
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { MAX_PASTED_CELLS, TOO_MANY_CELLS } from "@notorious/commands";
import { bulkSticky } from "../src/boardPort.ts";
import {
  BULK_COMMAND,
  BULK_ROW,
  bulkCall,
  bulkCount,
  BulkFlyout,
  bulkSection,
  bulkStatus,
  bulkStatusOf,
} from "../src/railBulk.tsx";
import { useBoardStore } from "../src/store/boardStore.ts";
import { flyoutSections, withBulk } from "../src/toolRail.tsx";
import { RAIL_SLOTS, slotOf } from "../src/toolSlots.ts";

Deno.test("bulk mode: the sticky's flyout ends with its row, after a rule", () => {
  const sticky = slotOf(RAIL_SLOTS, "sticky");
  assert(sticky !== undefined);
  assertEquals(sticky.bulk, "Bulk mode");
  assertEquals(bulkSection("Bulk mode"), {
    kind: "list",
    // No icon, so the whole name fits the two column flyout's 108 wide row (#2315).
    items: [{ id: BULK_ROW, label: "Bulk mode" }],
  });
  const own = sticky.flyout?.("pink-m", "light").sections ?? [];
  assertEquals(withBulk(sticky, own).at(-1), bulkSection("Bulk mode"));
  assertEquals(withBulk(sticky, own).length, own.length + 1);
  // Only the sticky has it: the note's slot is as it was. (The shape's, the frame's and the pen's
  // slots are their plugins'.)
  const note = slotOf(RAIL_SLOTS, "note");
  assert(note !== undefined && note.bulk === undefined);
  assert(flyoutSections(note).every((section) => section !== bulkSection("Bulk mode")));
  assert(
    !JSON.stringify(flyoutSections(note)).includes(BULK_ROW),
    "no Bulk mode row on another slot",
  );
});

Deno.test("bulk mode: each non-empty line is a sticky, whatever breaks the lines", () => {
  assertEquals(bulkCount("Flights\nHotel\nTrain"), 3);
  assertEquals(bulkCount("a\r\nb\rc"), 3, "Windows and old Mac breaks");
  // The paste reads a line or paragraph separator as a character, not a break, and so does this.
  assertEquals(bulkCount("c\u2028d\u2029e"), 1);
  assertEquals(bulkCount("a\n\n  \n\tb\n"), 2, "blank and space-only lines make nothing");
  assertEquals(bulkCount(""), 0);
  assertEquals(bulkCount(" \n\t\n "), 0);
});

Deno.test("bulk mode: boundary: what the panel says at 0, 1, 2, 5,000 and 5,001", () => {
  assertEquals(bulkStatus(0), {
    text: "Press Enter for each new sticky",
    ready: false,
    problem: false,
  });
  assertEquals(bulkStatus(1), { text: "1 sticky", ready: true, problem: false });
  assertEquals(bulkStatus(2).text, "2 stickies");
  assertEquals(bulkStatus(MAX_PASTED_CELLS), {
    text: "5,000 stickies",
    ready: true,
    problem: false,
  });
  assertEquals(bulkStatus(MAX_PASTED_CELLS + 1), {
    text: TOO_MANY_CELLS,
    ready: false,
    problem: true,
  });
  const lines = (count: number) => Array.from({ length: count }, (_, line) => `${line}`).join("\n");
  assertEquals(bulkStatus(bulkCount(lines(5_000))).ready, true);
  assertEquals(bulkStatus(bulkCount(lines(5_001))).ready, false);
});

Deno.test("bulk mode: Done runs app.sticky.bulk with the text as typed", () => {
  assertEquals(BULK_COMMAND, "app.sticky.bulk");
  assertEquals(bulkCall("a\n\nb"), { command: "app.sticky.bulk", input: { text: "a\n\nb" } });
});

Deno.test("bulk mode: the stickies take the sticky slot's last color and size", () => {
  const store = useBoardStore.getState();
  store.reset();
  store.chooseVariant("sticky", "pink-l");
  assertEquals(bulkSticky(), { color: "pink", size: "L" });
  store.chooseVariant("sticky", "size-m-blue");
  assertEquals(bulkSticky(), { color: "blue", size: "M" });
});

Deno.test("bulk mode: hostile: prototype words as the slot's choice give the sticky's own", async () => {
  const store = useBoardStore.getState();
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      store.chooseVariant("sticky", word);
      assertEquals(bulkSticky(), { color: "light_yellow", size: "S" }, word);
    }
  });
});

Deno.test("bulk mode: hostile: markup and look-alike text count as lines, quickly", () => {
  for (const edge of TEXT_EDGES) {
    const status = bulkStatusOf(edge);
    assert(
      status.text !== "" && !status.text.includes("[object"),
      JSON.stringify(edge).slice(0, 40),
    );
  }
  // A lone half of a surrogate pair is the paste's refusal, said, never thrown.
  assertEquals(bulkStatusOf("a\uD800"), {
    text: "The pasted text holds a broken character",
    ready: false,
    problem: true,
  });
  assertEquals(bulkCount("<script>alert(1)</script>\n\u202eevil\n\u200b"), 3);
  // A million characters over 5,001 lines is counted inside a keystroke's 16 ms budget.
  const big = Array.from({ length: 5_001 }, () => "x".repeat(199)).join("\n");
  const started = performance.now();
  assertEquals(bulkCount(big), 5_001);
  const took = performance.now() - started;
  assertFasterThan(took, 16, `counting took ${took} ms`);
});

Deno.test("bulk mode: the panel is a named dialog with the field, the count and Done", () => {
  const markup = renderToStaticMarkup(
    <BulkFlyout label="Bulk mode" spot={null} done={() => {}} close={() => {}} />,
  );
  assertStringIncludes(markup, 'role="dialog"');
  assertStringIncludes(markup, 'aria-label="Bulk mode"');
  assertStringIncludes(markup, 'aria-label="Ideas, one per line"');
  assertStringIncludes(markup, "Press Enter for each new sticky");
  assertStringIncludes(markup, 'role="status"');
  // Done waits for a line, and the panel waits for its spot before it shows.
  assert(/<button[^>]*disabled[^>]*>/.test(markup), "Done is dimmed with nothing typed");
  assertStringIncludes(markup, "visibility:hidden");
});
