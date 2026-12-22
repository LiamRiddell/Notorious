/// <reference no-default-lib="true" />
/// <reference lib="deno.worker" />
/**
 * @module
 * The link preview worker (ADR-0433): started by the shell host for one fetch of a web page's
 * preview tags or picture, it may reach that page's one host on port 443 and nothing else, and
 * reads no file but its own code.
 */
import { serveWorker } from "@notorious/protocol";
import { handleLinkPreviewMessage } from "./linkPreviewHandler.ts";

serveWorker(
  "preview",
  self,
  (data) => handleLinkPreviewMessage(data, (reply) => self.postMessage(reply)),
);
