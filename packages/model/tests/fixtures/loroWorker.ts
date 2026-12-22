/// <reference no-default-lib="true" />
/// <reference lib="deno.worker" />
/**
 * A worker for loroWasm.test.ts: it counts what Loro's memory takes (the high water must be the
 * first import, as in every real worker), makes a document and answers with its JSON and the
 * memory it saw, with the permissions the test gave it (none).
 */
import { wasmHighWater } from "../../src/wasmHighWater.ts";
import { LoroDoc } from "loro-crdt";

const document = new LoroDoc();
document.getMap("m").set("a", 1);
document.commit();
self.postMessage({ json: document.toJSON(), highWater: wasmHighWater() });
