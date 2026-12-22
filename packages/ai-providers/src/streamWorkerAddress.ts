/**
 * @module
 * Where the stream worker's module is, for the shell host that starts it as a thread (ADR-0536).
 * Kept apart from the worker's own file so that importing the address loads none of the worker.
 */

/**
 * The stream worker's module: the thread that runs one chat turn through the AI SDK, fenced to
 * the one host and port of the model asked.
 */
export const STREAM_WORKER_URL: URL = new URL("./streamWorker.ts", import.meta.url);
