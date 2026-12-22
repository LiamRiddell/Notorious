/**
 * @module
 * The link cards' part of the performance probe (../scripts/linkCardsProbe.ts, 0.31.0 S4 and S3):
 * the board of 1,000 link cards and the export of them at 4x are each held to a checked-in budget,
 * a reading is read from what the page published and never trusted for its shape, and the export's
 * longest page frame decides whether the report passes.
 */
import { assert, assertEquals } from "@std/assert";
import { NUMERIC_EDGES, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { budgetOf } from "../scripts/frameStatistics.ts";
import {
  LINK_CARDS_BOARD,
  LINK_CARDS_BUDGET,
  LINK_EXPORT_BUDGET,
  linkExportReading,
  linkExportReport,
} from "../scripts/linkCardsProbe.ts";

/**
 * The budgets the probe reads, as checked in.
 */
const BUDGETS: unknown = JSON.parse(
  await Deno.readTextFile(new URL("../../benchmarks/budgets.json", import.meta.url)),
);

Deno.test("link cards probe: the board and the export are held to budgets that are checked in", () => {
  assertEquals(budgetOf(BUDGETS, LINK_CARDS_BUDGET)?.limit, 60);
  assertEquals(budgetOf(BUDGETS, LINK_EXPORT_BUDGET)?.limit, 50);
  assertEquals(budgetOf(BUDGETS, LINK_EXPORT_BUDGET)?.kind, "max");
  assertEquals(LINK_CARDS_BOARD.minimumBlocks, 1_000);
  assertEquals(LINK_CARDS_BOARD.budget, LINK_CARDS_BUDGET);
});

Deno.test("link cards probe: a reading needs every number, finite", () => {
  const good = { blocks: 1_000, frames: 40, p95: 5, max: 12 };
  assertEquals(linkExportReading(good), good);
  const refused: unknown[] = [
    undefined,
    null,
    "reading",
    [],
    {},
    ...PROTOTYPE_WORDS.map((word) => ({ [word]: 1 })),
    ...TEXT_EDGES.map((text) => ({ ...good, max: text })),
    ...NUMERIC_EDGES.filter((value) => !Number.isFinite(value)).map((value) => ({
      ...good,
      max: value,
    })),
    { ...good, frames: undefined },
  ];
  for (const value of refused) assertEquals(linkExportReading(value), null);
});

Deno.test("link cards probe: the export passes only with every card painted over frames and its longest frame within 50 ms", () => {
  const passes = (reading: { blocks: number; frames: number; p95: number; max: number }) => {
    const checked = linkExportReport(BUDGETS, reading)["budgets"];
    return Array.isArray(checked) && checked[0]?.passes === true;
  };
  assert(passes({ blocks: 1_000, frames: 40, p95: 8, max: 50 }));
  assert(!passes({ blocks: 1_000, frames: 40, p95: 8, max: 50.5 }), "a frame past the budget");
  assert(!passes({ blocks: 999, frames: 40, p95: 8, max: 10 }), "a card left out");
  assert(
    !passes({ blocks: 1_000, frames: 1, p95: 8, max: 10 }),
    "painted in one frame is no slice",
  );
});
