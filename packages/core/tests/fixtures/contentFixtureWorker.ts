/// <reference no-default-lib="true" />
/// <reference lib="deno.worker" />
/**
 * @module
 * A content worker for the content pool's tests (#1666): the package's own worker, with the edit
 * set's fixture type joined as the timers plugin's, so a document of it opens and edits as a
 * plugin's would in the app's composed entry, and the window query's rows fixture as the tables
 * plugin's.
 */
// First, so the worker's WebAssembly high water sees Loro's memory made (#1667).
import "@notorious/model/wasmHighWater";
import { joinContentType } from "@notorious/model";
import { FIXTURE_CARDS, FIXTURE_ROWS } from "#content-fixtures";
import "@notorious/collaboration-server/contentWorker";

joinContentType("timers", FIXTURE_CARDS);
joinContentType("tables", FIXTURE_ROWS);
