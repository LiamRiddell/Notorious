/// <reference no-default-lib="true" />
/// <reference lib="deno.worker" />
// A worker that claims to be a search thread, to prove the core checks the role.
import { serveWorker } from "@notorious/protocol";

serveWorker("search", self);
