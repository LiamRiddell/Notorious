import { assert, assertEquals } from "@std/assert";
import { CrdtDocument, joinContentType, planDocumentOf } from "@notorious/model";
import { DATASET, datasetColumns, datasetRows } from "@notorious/plugin-tables/model";
import { buildTableState } from "../tablesState.ts";
import { measureWithTables } from "../tablesMemory.ts";

joinContentType("tables", DATASET);

Deno.test("tables memory: the state built holds every row and column, and opens as the plugin's dataset", () => {
  const document = CrdtDocument.create();
  document.import(buildTableState(450, 3));
  assertEquals(datasetColumns(planDocumentOf(document, DATASET)).length, 3);
  assertEquals(datasetRows(planDocumentOf(document, DATASET)).length, 450);
});

Deno.test("tables memory: a table with no rows or columns is still a state that opens", () => {
  const document = CrdtDocument.create();
  document.import(buildTableState(0, 0));
  assertEquals(datasetRows(planDocumentOf(document, DATASET)).length, 0);
});

Deno.test("tables memory: a table open in the content worker is read as memory the worker holds, and stops", async () => {
  const memory = await measureWithTables(1);
  try {
    assert(memory.megabytes > 0 && Number.isFinite(memory.megabytes));
    assert(Number.isNaN(memory.workerMegabytes) || memory.workerMegabytes > 0);
  } finally {
    memory.stop();
  }
});
