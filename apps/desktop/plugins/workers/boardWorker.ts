/// <reference no-default-lib="true" />
/// <reference lib="deno.worker" />
/**
 * @module
 * The app's board worker (ADR-0364): the collaboration server's own worker, composed with the
 * commands of the plugin packages the core is composed with (`../core.ts`), so the edits a plugin
 * package declares plan on the board as the shared packages' do. Importing the server's worker
 * starts it; composing it here runs before the worker can hear its first message. It joins the
 * plugin packages' model parts first (`../../workers/composedModel.ts`, ADR-0368), so every kind a plugin owns
 * is known before a block is read. Its first import is the WebAssembly high water, so the worker
 * sees every Loro memory made and tells the core how much each board's opening grew (#1667).
 */
import "@notorious/model/wasmHighWater";
import "../../workers/composedModel.ts";
import { composeBoardWorker } from "@notorious/collaboration-server/worker";
import { CORE_PLUGIN_PACKAGES } from "../core.ts";

composeBoardWorker(CORE_PLUGIN_PACKAGES);
