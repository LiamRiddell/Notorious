/**
 * @module
 * The content worker as the app starts it (ADR-0436, #1666): it hosts the content actors of the
 * content documents the core places on it. It joins the plugin packages' model parts first
 * (`composedModel.ts`), so every content type a plugin owns is known before a document opens,
 * then runs the package's own worker module. The core starts it from here (`workerEntries.ts` in
 * `@notorious/core`) under the package module's fence: no file, network or native access.
 */
// First, so the worker's WebAssembly high water sees Loro's memory made (#1667).
import "@notorious/model/wasmHighWater";
import "./composedModel.ts";
import "@notorious/collaboration-server/contentWorker";
