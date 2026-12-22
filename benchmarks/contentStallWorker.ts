/// <reference no-default-lib="true" />
/// <reference lib="deno.worker" />
/**
 * @module
 * The content worker the board stall benchmark runs (#1666, ADR-0414 §3): the package's own
 * content worker with the benchmark's dataset type joined, a cells map large enough for 200,000
 * cells, and the rows dataset of the query benchmark, so a document of either opens, sorts and
 * edits as a plugin's would.
 */
import { joinContentType } from "@notorious/model";
import "@notorious/collaboration-server/contentWorker";
import { ROWS_TYPE } from "./contentQuery.ts";
import { STALL_DATASET } from "./contentStallType.ts";

joinContentType("tables", STALL_DATASET);
// The rows dataset whose windows the second load asks for, sorted, as a view does (ADR-0437).
joinContentType("tables", ROWS_TYPE);
