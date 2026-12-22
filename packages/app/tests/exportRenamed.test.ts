/**
 * @module
 * The export's done line lists the names it changed so Windows accepts them (#1381): each as it
 * was, in quotes, and as it was written, at most a few by name and the rest counted, after the
 * line that says what was written.
 */
import { assertEquals } from "@std/assert";
import { check } from "@notorious/validation";
import { EXPORT_RESULT } from "@notorious/protocol";
import { exportSummary, LISTED_RENAMES, renamedSentence } from "../src/exportDialog.tsx";

const OPEN = "\u201c";
const CLOSE = "\u201d";

Deno.test("renamedSentence: nothing renamed says nothing", () => {
  assertEquals(renamedSentence(undefined), "");
  assertEquals(renamedSentence([]), "");
});

Deno.test("renamedSentence: one, two and three names are listed in a sentence", () => {
  assertEquals(
    renamedSentence([{ from: "CON", to: "_CON.canvas" }]),
    `Renamed so Windows accepts it: ${OPEN}CON${CLOSE} as _CON.canvas`,
  );
  assertEquals(
    renamedSentence([{ from: "CON", to: "_CON.md" }, { from: "Q3: plan", to: "Q3 plan.md" }]),
    `Renamed so Windows accepts them: ${OPEN}CON${CLOSE} as _CON.md and ${OPEN}Q3: plan${CLOSE} as Q3 plan.md`,
  );
  const three = [
    { from: "a?", to: "a.md" },
    { from: "b.", to: "b.md" },
    { from: "c ", to: "c.md" },
  ];
  assertEquals(
    renamedSentence(three),
    `Renamed so Windows accepts them: ${OPEN}a?${CLOSE} as a.md, ${OPEN}b.${CLOSE} as b.md and ${OPEN}c ${CLOSE} as c.md`,
  );
});

Deno.test("renamedSentence: past the few listed by name, the rest are counted", () => {
  const many = Array.from({ length: LISTED_RENAMES + 4 }, (_, index) => ({
    from: `n${index}?`,
    to: `n${index}.md`,
  }));
  assertEquals(
    renamedSentence(many),
    `Renamed so Windows accepts them: ${OPEN}n0?${CLOSE} as n0.md, ${OPEN}n1?${CLOSE} as n1.md, ${OPEN}n2?${CLOSE} as n2.md and 4 more`,
  );
});

Deno.test("exportSummary: the renamed sentence follows what was written", () => {
  const outcome = {
    folder: "D:\\Exports",
    written: ["Work/_AUX/Plan.canvas"],
    renamed: [{ from: "AUX", to: "_AUX" }],
  };
  assertEquals(
    exportSummary("Work", outcome),
    `Exported Work to D:\\Exports\\Work. Renamed so Windows accepts it: ${OPEN}AUX${CLOSE} as _AUX`,
  );
  assertEquals(
    exportSummary("Work", { folder: "D:\\Exports", written: ["Plan.canvas"] }),
    "Exported Plan.canvas to D:\\Exports",
  );
});

Deno.test("exportSummary: hostile: script-shaped and disguised names stay text", () => {
  const renamed = [{ from: "<img src=x onerror=alert(1)>", to: "img src=x onerror=alert(1).md" }];
  const line = renamedSentence(renamed);
  assertEquals(line.includes("<img src=x onerror=alert(1)>"), true);
  // The core shows hidden characters as U+FFFD; whatever arrives is read through the schema.
  assertEquals(check(EXPORT_RESULT, { folder: "D:\\x", written: [], renamed }).ok, true);
  for (
    const hostile of [
      [{ from: "x", to: "" }],
      [{ from: "x".repeat(301), to: "x.md" }],
      [{ from: "x", to: "y", extra: 1 }],
      [{ from: 1, to: "y" }],
      "renamed",
    ]
  ) {
    const read = check(EXPORT_RESULT, { folder: "D:\\x", written: [], renamed: hostile });
    assertEquals(read.ok, false, JSON.stringify(hostile));
  }
});
