/**
 * @module
 * Everything the sync plugin hands the page (ADR-0364, ADR-0383): its commands, Settings, Storage
 * and the Storage row under This vault. It has no board parts: syncing works on the vault's files,
 * never on an open board.
 *
 * ```mermaid
 * flowchart LR
 *   PAGE["SYNC_PAGE"] --> CMDS["SYNC_COMMANDS"]
 *   PAGE --> SETTINGS["settingsViews.storage: StorageSettings"]
 *   PAGE --> ROWS["vaultSidebarRows: STORAGE_ROW"]
 * ```
 */
import type { PagePlugin } from "@notorious/app/plugin";
import { SYNC_COMMANDS } from "./syncCommands.ts";
import { STORAGE_ROW, StorageSettings } from "./syncViews.tsx";
import { SYNC_WORDS_PART } from "./syncWords.ts";

/**
 * The sync plugin's page parts.
 */
export const SYNC_PAGE: PagePlugin = Object.freeze({
  plugin: "sync",
  commands: SYNC_COMMANDS,
  settingsViews: Object.freeze({ storage: StorageSettings }),
  vaultSidebarRows: Object.freeze([STORAGE_ROW]),
  words: SYNC_WORDS_PART,
});
