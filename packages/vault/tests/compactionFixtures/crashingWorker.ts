/// <reference no-default-lib="true" />
/// <reference lib="deno.worker" />
/**
 * @module
 * A compaction worker that dies mid-compaction, as one out of memory would: the failure reaches
 * its supervisor as the worker's error, never as an answer (compactionSupervisor.test.ts).
 */
import { IOError } from "@notorious/validation/errors";

self.onmessage = () => {
  throw new IOError({ code: "io.failed", message: "the compaction worker was stopped mid-run" });
};
