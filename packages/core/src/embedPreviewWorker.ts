/// <reference no-default-lib="true" />
/// <reference lib="deno.worker" />
/**
 * @module
 * The preview worker (#182, ADR-0268): started by the shell host for one fetch of a video link's
 * title and thumbnail, it may reach that provider's oEmbed host and picture host and nothing else,
 * and reads no file but its own code.
 */
import { serveWorker } from "@notorious/protocol";
import { handleEmbedPreviewMessage } from "./embedPreviewHandler.ts";

serveWorker(
  "preview",
  self,
  (data) => handleEmbedPreviewMessage(data, (reply) => self.postMessage(reply)),
);
