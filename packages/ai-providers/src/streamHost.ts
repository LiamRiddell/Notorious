/**
 * @module
 * What the core worker and the shell host take from the stream worker's package without loading the
 * AI SDK (ADR-0536): the address of the worker's module and the messages of a turn. The package's
 * main entry carries the turn runner, which loads the SDK, which reads the host name and needs
 * the worker's own permissions; this entry carries none of it.
 */
export { type CheckedAddress, checkModelAddress } from "./addressRule.ts";
export { STREAM_WORKER_URL } from "./streamWorkerAddress.ts";
export {
  MAX_STREAM_MESSAGES,
  MAX_STREAM_TEXT,
  MAX_STREAM_TOOLS,
  STREAM_MESSAGE,
  STREAM_TOOL,
} from "./streamMessages.ts";
