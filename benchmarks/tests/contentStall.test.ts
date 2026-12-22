/**
 * The board stall benchmark (#1666): a short run types into the board while the content pool works,
 * measures both phases and keeps the content pool busy meanwhile; a dataset of a few cells builds
 * whole, and the budget it is held to is listed.
 */
import { assert, assertEquals } from "@std/assert";
import { contentPlainValue, CrdtDocument, joinContentType } from "@notorious/model";
import { datasetState, measureStall } from "../contentStall.ts";
import { STALL_DATASET } from "../contentStallType.ts";
import { readBudgetsFile } from "../budgetCheck.ts";

joinContentType("tables", STALL_DATASET);

Deno.test("bench content stall: a dataset of 25 cells builds whole", () => {
  const document = CrdtDocument.create();
  document.import(datasetState(25));
  const cells = contentPlainValue(document, STALL_DATASET)["cells"];
  assertEquals(Object.keys(Object(cells)).length, 25);
});

Deno.test("bench content stall: a short run measures both phases with the content pool busy", async () => {
  const readings = await measureStall(20, 20_000, 500);
  assert(Number.isFinite(readings.idleP95Ms) && readings.idleP95Ms >= 0);
  assert(Number.isFinite(readings.loadedP95Ms) && readings.loadedP95Ms >= 0);
  assert(readings.loadedMaxMs >= readings.loadedP95Ms);
  assert(readings.contentRounds >= 0);
  // The window queries' phase is measured too, over a document of a few rows.
  assert(Number.isFinite(readings.queriedP95Ms) && readings.queriedP95Ms >= 0);
  assert(readings.queriedMaxMs >= readings.queriedP95Ms);
  assert(readings.queryRounds >= 0);
});

Deno.test("bench content stall: its budget is listed at 16 ms", async () => {
  const file = await readBudgetsFile();
  const budgets = Reflect.get(Object(file), "budgets");
  assert(Array.isArray(budgets));
  const found = budgets.find((budget) =>
    Reflect.get(Object(budget), "id") === "content.board-stall.query"
  );
  assertEquals(Reflect.get(Object(found), "limit"), 16);
});
