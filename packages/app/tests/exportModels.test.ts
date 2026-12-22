/**
 * @module
 * The page reads an export's progress and result through the protocol's shared models
 * (`EXPORT_PROGRESS_COUNTS`, `EXPORT_RESULT`), the ones the core's event and answer are checked
 * against, and gives every entry a steady tone without claiming the list has one. Ordinary,
 * boundary and hostile values.
 */
import { assert, assertEquals } from "@std/assert";
import {
  expectPrototypeUntouched,
  NUMERIC_EDGES,
  PROTOTYPE_WORDS,
  TEXT_EDGES,
  VALUE_EDGES,
} from "#test-kit";
import { CORE_EVENTS, EXPORT_PROGRESS_COUNTS, EXPORT_RESULT } from "@notorious/protocol";
import { is } from "@notorious/validation";
import { exportedItem, exportSummary } from "../src/exportDialog.tsx";
import { readExportProgress } from "../src/store/appStore.ts";
import { toneOf } from "../src/vaultHome/homeHelpers.ts";

Deno.test("export progress: the page reads the same model the core's event is checked with", () => {
  assert(CORE_EVENTS.get("export.progress")?.data === EXPORT_PROGRESS_COUNTS);
  assertEquals(readExportProgress(1_000_000, 1_000_000), { written: 1_000_000, total: 1_000_000 });
  assertEquals(readExportProgress(0, 1_000_001), null, "past the model's range");
  assertEquals(readExportProgress(-0, 0), { written: -0, total: 0 });
});

Deno.test("export progress: hostile: only two whole counts in range are read", async () => {
  await expectPrototypeUntouched(() => {
    for (const value of [...VALUE_EDGES, ...NUMERIC_EDGES]) {
      const fits = typeof value === "number" && Number.isInteger(value) && value >= 0 &&
        value <= 1_000_000;
      assertEquals(readExportProgress(value, 1_000_000) !== null, fits, typeof value);
      assertEquals(readExportProgress(0, value) !== null, fits, typeof value);
    }
    for (const word of PROTOTYPE_WORDS) assertEquals(readExportProgress(word, word), null, word);
    // A count with a valueOf is an object, not a count.
    assertEquals(readExportProgress({ valueOf: () => 1 }, 2), null);
  });
});

Deno.test("export summary: what was written is said without claiming there is a first file", () => {
  const result = { folder: "C:\\Exports", written: [] };
  assert(is(EXPORT_RESULT, result));
  assertEquals(exportSummary("Trip", result), "Trip had nothing to export");
  assertEquals(exportedItem(result), "C:\\Exports");
  const one = { folder: "/home/sam", written: ["Trip.canvas"] };
  assertEquals(exportSummary("Trip", one), "Exported Trip.canvas to /home/sam");
  const project = { folder: "C:\\Exports", written: ["Trip/a.md", "Trip/b.md"] };
  assertEquals(exportSummary("Trip", project), "Exported Trip to C:\\Exports\\Trip");
  const many = { folder: "/x", written: ["a.md", "b.md"] };
  assertEquals(exportSummary("Trip", many), "Exported 2 files to /x");
});

Deno.test("export summary: hostile: odd file names read as text and never throw", async () => {
  await expectPrototypeUntouched(() => {
    for (const name of [...TEXT_EDGES, ...PROTOTYPE_WORDS]) {
      const summary = exportSummary(name, { folder: "/x", written: [name] });
      assert(summary.startsWith("Exported ") || summary.endsWith("had nothing to export"));
      assertEquals(typeof exportedItem({ folder: "/x", written: [name, name] }), "string");
    }
  });
});

Deno.test("tones: every id gets one of the tones, the same one each time", async () => {
  const tones = new Set(["signal", "amber", "blue", "green", "violet", "pink", "red"]);
  await expectPrototypeUntouched(() => {
    for (const id of [...TEXT_EDGES, ...PROTOTYPE_WORDS, "", "\ud800", "x".repeat(100_000)]) {
      const tone = toneOf(id);
      assert(tones.has(tone), `${tone} for ${id.slice(0, 20)}`);
      assertEquals(toneOf(id), tone);
    }
  });
});
