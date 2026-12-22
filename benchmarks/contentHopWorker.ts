/// <reference no-default-lib="true" />
/// <reference lib="deno.worker" />
/**
 * @module
 * The two workers of the content benchmark's hop (#1661), told apart by their name: `content`,
 * the content actor holding a dataset document, which applies each cell edit, commits it and
 * answers with the update; and `board`, the board worker, which sends the edits one after another
 * and times each round trip. A message that does not read is a fault: it throws, and the main
 * thread's error handler for the worker fails the run.
 */
import { LoroDoc } from "loro-crdt";
import { check, type Schema } from "@notorious/validation";
import { FormatError, InvalidOperationError } from "@notorious/validation/errors";
import { APPLIED_MESSAGE, EDIT_MESSAGE, OPEN_MESSAGE, RUN_MESSAGE } from "./contentHopMessages.ts";
import { columnId } from "./contentData.ts";
import { datasetBuckets, datasetRow, setCell } from "./contentDataset.ts";

/**
 * One cell edit: its row, its column and the value typed.
 */
interface Cell {
  readonly row: string;
  readonly column: string;
  readonly value: string;
}

/**
 * `data` read through `schema`; anything else is a fault in the benchmark.
 */
function readMessage<Value>(schema: Schema<Value>, data: unknown, what: string): Value {
  const result = check(schema, data);
  if (!result.ok) throw new FormatError({ message: `${what}: ${result.problem.message}` });
  return result.value;
}

/**
 * The port a message carried; one without is a fault.
 */
function portOf(event: MessageEvent): MessagePort {
  const port = event.ports[0];
  if (port === undefined) throw new InvalidOperationError({ message: "no port came with it" });
  return port;
}

/**
 * The content actor: opens the dataset, then applies every edit that arrives on the port.
 */
function serveContent(event: MessageEvent): void {
  const open = readMessage(OPEN_MESSAGE, event.data, "open");
  const port = portOf(event);
  const document = new LoroDoc();
  document.import(open.snapshot);
  const buckets = datasetBuckets(document);
  if (buckets === null) throw new FormatError({ message: "the dataset records no bucket count" });
  port.onmessage = (edit: MessageEvent) => {
    const cell = readMessage(EDIT_MESSAGE, edit.data, "edit");
    const version = document.oplogVersion();
    setCell(document, buckets, cell);
    document.commit();
    port.postMessage({
      type: "applied",
      update: document.export({ mode: "update", from: version }),
    });
  };
  self.postMessage({ type: "ready", buckets });
}

/**
 * Sends one edit through `port` and resolves with the update's bytes when the answer arrives.
 */
function roundTrip(port: MessagePort, cell: Cell): Promise<number> {
  return new Promise((resolve, reject) => {
    port.onmessage = (answer: MessageEvent) => {
      const applied = check(APPLIED_MESSAGE, answer.data);
      if (applied.ok) resolve(applied.value.update.byteLength);
      else reject(new FormatError({ message: `applied: ${applied.problem.message}` }));
    };
    port.postMessage({ type: "edit", ...cell });
  });
}

/**
 * The board worker: types into cells one key at a time, each key an edit sent to the content
 * actor and waited for, and reports every round trip.
 */
async function serveBoard(event: MessageEvent): Promise<void> {
  const run = readMessage(RUN_MESSAGE, event.data, "run");
  const port = portOf(event);
  const latencies: number[] = [];
  const updateBytes: number[] = [];
  const typed = "budget review 2026";
  for (let edit = 0; edit < run.edits; edit++) {
    // Each key types one more character of a word into a cell, as a person typing would.
    const keys = 1 + (edit % typed.length);
    const row = datasetRow((edit * 7919) % run.rows);
    const column = columnId(Math.floor(edit / typed.length) % run.columns);
    const started = performance.now();
    updateBytes.push(await roundTrip(port, { row, column, value: typed.slice(0, keys) }));
    latencies.push(performance.now() - started);
  }
  self.postMessage({ type: "done", latencies, updateBytes });
}

self.onmessage = (event: MessageEvent) => {
  if (self.name === "content") serveContent(event);
  else if (self.name === "board") void serveBoard(event);
  else throw new InvalidOperationError({ message: "a hop worker is named content or board" });
};
