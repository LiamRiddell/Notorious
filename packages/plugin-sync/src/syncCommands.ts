/**
 * @module
 * The sync plugin's commands (#1424, ADR-0333, ADR-0383): adding, testing, pausing and removing
 * the open vault's storage backends, and showing its sync key. They are app commands, the
 * person's alone: each takes a secret, chooses where the vault's files go or answers one, so none
 * is an MCP tool and no agent is offered one. They are data only, read by the core, its MCP
 * gateway and the page alike; the core answers them (`packages/core/src/syncPlugin.ts`), and the
 * backends, their syncs and the sync providers stay the core's.
 */
import { type AppCommand, boolean, type CommandPlugin, object } from "@notorious/commands";
import { ADD_STORAGE_BACKEND, STORAGE_BACKEND_ID } from "@notorious/protocol";

/**
 * The storage commands, in the order the tool list shows them.
 */
export const SYNC_APP_COMMANDS: readonly AppCommand[] = Object.freeze([
  {
    kind: "app",
    name: "app.storage.add",
    title: "Add a storage backend",
    description: "Adds a storage backend the open vault syncs to on this device (#1424, " +
      "ADR-0333): an S3-compatible bucket (`s3`: endpoint, region, bucket, access key id and " +
      "secret) or a WebDAV folder (`webdav`: its address, user name and password). The " +
      "credentials and the vault's sync key are kept in Windows Credential Manager, never in " +
      "the vault or the app data folder, and are never sent back, logged, synced or exported. " +
      "With `syncKey`, the key copied from another device is kept, so both seal files alike. " +
      "It takes a secret and chooses where the vault's files go, so it is the person's alone " +
      "and is not an MCP tool.",
    effect: "write",
    input: ADD_STORAGE_BACKEND,
  },
  {
    kind: "app",
    name: "app.storage.test",
    title: "Test a storage backend",
    description: "Reaches a backend of the open vault from a worker fenced to its one host, " +
      "writes a probe file twice to check it refuses an overwrite as the vault needs, and " +
      "shows the outcome as the backend's status, with its reason in one sentence. The " +
      "person's alone, like adding one; not offered to agents.",
    effect: "write",
    input: object({ backend: STORAGE_BACKEND_ID }),
  },
  {
    kind: "app",
    name: "app.storage.pause",
    title: "Pause a storage backend",
    description: "Pauses syncing the open vault to a backend (`paused: true`), or carries on " +
      "(`paused: false`). A paused backend is reached by nothing: its host leaves the sync " +
      "worker's network permission. The person's alone; not offered to agents.",
    effect: "write",
    input: object({ backend: STORAGE_BACKEND_ID, paused: boolean() }),
  },
  {
    kind: "app",
    name: "app.storage.remove",
    title: "Remove a storage backend",
    description: "Removes a backend from the open vault on this device and deletes its " +
      "credentials from Windows Credential Manager. The files already there stay where they " +
      "are. The person's alone; not offered to agents.",
    effect: "write",
    input: object({ backend: STORAGE_BACKEND_ID }),
  },
  {
    kind: "app",
    name: "app.storage.key.show",
    title: "Show the vault's sync key",
    description: "Answers the open vault's sync key, for the person to copy to another device " +
      "that syncs the same vault. It is the one secret ever sent back, to the person's own " +
      "window alone: it is not an MCP tool and no agent is offered it.",
    effect: "read",
    input: object({}),
  },
]);

/**
 * What the sync plugin hands the command registry of every process (ADR-0364).
 */
export const SYNC_COMMANDS: CommandPlugin = Object.freeze({
  plugin: "sync",
  commands: SYNC_APP_COMMANDS,
});
