/**
 * @module
 * Stand-ins for the sync plugin's five storage commands (`app.storage.add`, `.test`, `.pause`,
 * `.remove` and `.key.show`), which its package declares and the app composes
 * (`@notorious/plugin-sync`, ADR-0383). No package under `packages/` imports a plugin package, so
 * the core's tests hand their registry these, made from the inputs the protocol owns; the core's
 * answer to each is the core's, and the plugin's own commands are tested in its package and
 * through the app's composition.
 */
import { type AppCommand, boolean, type CommandPlugin, object } from "@notorious/commands";
import { ADD_STORAGE_BACKEND, STORAGE_BACKEND_ID } from "@notorious/protocol";

/**
 * One app command that reads `input`.
 */
function app(name: string, input: AppCommand["input"], effect: "read" | "write"): AppCommand {
  return { kind: "app", name, title: name, description: name, effect, input };
}

/**
 * The sync plugin's storage commands, as the core reads them.
 */
export const SYNC_STAND_INS: CommandPlugin = Object.freeze({
  plugin: "sync",
  commands: Object.freeze([
    app("app.storage.add", ADD_STORAGE_BACKEND, "write"),
    app("app.storage.test", object({ backend: STORAGE_BACKEND_ID }), "write"),
    app("app.storage.pause", object({ backend: STORAGE_BACKEND_ID, paused: boolean() }), "write"),
    app("app.storage.remove", object({ backend: STORAGE_BACKEND_ID }), "write"),
    app("app.storage.key.show", object({}), "read"),
  ]),
});
