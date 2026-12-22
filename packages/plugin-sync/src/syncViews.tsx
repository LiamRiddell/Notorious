/**
 * @module
 * What the sync plugin draws on the app's own screens (ADR-0383): Settings, Storage, its actions
 * made from the app's command port, and the Storage row under This vault in the vault's sidebar.
 * Each is drawn only while the plugin is on; the backends themselves stay the core's and reach
 * these views in the app snapshot (`storage`), which never holds a credential.
 *
 * ```mermaid
 * flowchart LR
 *   APP["App snapshot: storage"] --> SETTINGS["StorageSettings: StorageBackends"]
 *   PORT["AppCommandPort"] -->|"storageActions"| SETTINGS
 *   APP --> ROW["STORAGE_ROW: StorageSidebarItem"]
 * ```
 */
import type { ReactNode } from "react";
import { STORAGE_KEY_ANSWER } from "@notorious/protocol";
import type {
  AppCommandPort,
  AppSnapshot,
  SettingsViewProps,
  VaultSidebarRow,
  VaultSidebarRowProps,
} from "@notorious/app/plugin";
import { type StorageActions, StorageBackends } from "./storageBackends.tsx";
import { StorageSidebarItem } from "./storageSidebar.tsx";
import { storageSummary } from "./storageStatus.ts";

/**
 * Settings, Storage's actions, each a registered command run through the app's port: the
 * credentials go in `app.storage.add` alone, and the sync key comes back only on Show sync key.
 */
export function storageActions(commands: AppCommandPort): StorageActions {
  return {
    addBackend: (input) => commands.run("app.storage.add", { ...input }),
    testBackend: (backend) => commands.run("app.storage.test", { backend }),
    pauseBackend: (backend, paused) => commands.run("app.storage.pause", { backend, paused }),
    removeBackend: (backend) => commands.run("app.storage.remove", { backend }),
    showSyncKey: async () =>
      (await commands.ask("app.storage.key.show", {}, STORAGE_KEY_ANSWER)).key,
  };
}

/**
 * Settings, Storage for the open vault, with its actions where the app can run them. Settings
 * draws it only with a vault open.
 */
export function StorageSettings(props: SettingsViewProps): ReactNode {
  const commands = props.commands;
  return (
    <StorageBackends
      storage={props.app.storage}
      vault={props.app.vault?.name ?? ""}
      {...(commands === undefined ? {} : { actions: storageActions(commands) })}
    />
  );
}

/**
 * The Storage row, opening Settings, Storage where it can.
 */
function StorageRow(props: VaultSidebarRowProps): ReactNode {
  return (
    <StorageSidebarItem
      storage={props.app.storage}
      {...(props.open === undefined ? {} : { open: props.open })}
    />
  );
}

/**
 * The Storage row under This vault, shown once the vault has a backend.
 */
export const STORAGE_ROW: VaultSidebarRow = Object.freeze({
  shows: (app: AppSnapshot) => storageSummary(app.storage) !== null,
  Row: StorageRow,
});
