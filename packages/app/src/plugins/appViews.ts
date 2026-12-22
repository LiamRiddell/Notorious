/**
 * @module
 * The parts a plugin draws on the app's own screens, outside any board (ADR-0383): a section of
 * Settings and a row in the navigation panel's foot (ADR-0565). Each is drawn only while its plugin is on, and runs
 * the app's commands through an `AppCommandPort`, never the bridge. The sync plugin's Storage
 * section and Storage row are the first; the AI agent plugin's models at the top of Agents are
 * the next (ADR-0382), and the encryption plugin's Encryption in Settings, Vault (ADR-0398).
 *
 * ```mermaid
 * flowchart LR
 *   PLUGIN["PagePlugin"] -->|"settingsViews"| SETTINGS["Settings: the section's page"]
 *   PLUGIN -->|"vaultSidebarRows"| SIDEBAR["Navigation panel: foot"]
 *   SETTINGS -->|"AppCommandPort"| CORE["The core's app commands"]
 * ```
 */
import type { ComponentType } from "react";
import type { Schema } from "@notorious/validation";
import type { AppSnapshot } from "../types.ts";

/**
 * How a view on the app's own screens runs an app command: `run` for one that answers the app,
 * which the page then shows, and `ask` for one that answers something else, read through
 * `answer`. Both reject with the core's reason when it refuses.
 */
export interface AppCommandPort {
  run(command: string, input: Readonly<Record<string, unknown>>): Promise<void>;
  ask<Answer>(
    command: string,
    input: Readonly<Record<string, unknown>>,
    answer: Schema<Answer>,
  ): Promise<Answer>;
  /**
   * Follows a Core API topic for the window's page, as the bridge does: the listener hears its
   * snapshot, then each event after it, and the answer stops following. Rejects when the core
   * refuses the topic. The agent chat follows `run/<id>` with it on a screen with no board, so a
   * reply streams there as on a board (ADR-0538, ADR-0540). Absent where the bridge cannot follow.
   */
  follow?(
    topic: string,
    listener: (event: { readonly name: string; readonly data: unknown }) => void,
  ): Promise<() => void>;
}

/**
 * What a Settings section a plugin draws is given: the app as the core last told it, and how it
 * runs app commands, absent where the app cannot (the section then draws with no actions).
 */
export interface SettingsViewProps {
  readonly app: AppSnapshot;
  readonly commands?: AppCommandPort;
}

/**
 * The Settings sections a plugin draws, by the section. Settings lists a section only while a
 * plugin that draws it is on.
 */
export interface SettingsViews {
  /**
   * Storage, the open vault's backends (the sync plugin's).
   */
  readonly storage?: ComponentType<SettingsViewProps>;
  /**
   * The models at the top of Agents (the AI agent plugin's, ADR-0382).
   */
  readonly agents?: ComponentType<SettingsViewProps>;
  /**
   * Encryption in Settings, Vault: how the open vault's files stand, Encrypt this vault and Show
   * the key (the encryption plugin's, ADR-0398). Settings draws it under History kept, only with
   * a vault open and only while the plugin is on, which it always is while an encrypted vault is
   * open (ADR-0362).
   */
  readonly encryption?: ComponentType<SettingsViewProps>;
}

/**
 * What a row a plugin adds to the navigation panel's foot is given: the app, and what opens the
 * plugin's Settings section, absent where Settings cannot be opened.
 */
export interface VaultSidebarRowProps {
  readonly app: AppSnapshot;
  readonly open?: () => void;
}

/**
 * A row a plugin adds to the navigation panel's foot, above Settings.
 */
export interface VaultSidebarRow {
  /**
   * Whether the row draws anything for `app`, so the foot holds nothing for a row that would be empty.
   */
  shows(app: AppSnapshot): boolean;
  /**
   * The row itself.
   */
  readonly Row: ComponentType<VaultSidebarRowProps>;
}
