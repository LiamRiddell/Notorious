/**
 * @module
 *
 * The app and vault snapshots the core sends the window, and the changes that follow them.
 */
import type { InferReadonly } from "@notorious/validation";
import { BOARD_ID_PATTERN, MAX_NAME } from "./collaboration.ts";
import { PREFERENCES } from "./preferences.ts";
import { boolean, list, nullable, object, oneOf, optional, text } from "./schema.ts";
import { RETENTION_CHOICES } from "./retention.ts";
import { PEN_PRESETS } from "./penPreset.ts";
import { BRAND_COLORS } from "./brandColor.ts";
import { TEMPLATES } from "./template.ts";
import { STYLE_PRESETS } from "./stylePreset.ts";
import { PLUGINS_VIEW } from "./pluginsView.ts";
import { CODE_MODE_SNAPSHOT_FIELDS } from "./codeModeRunsView.ts";
import { AGENT_MODEL_ID, AGENT_MODELS, KEY_STORE_KINDS } from "./agentModel.ts";
import { PROVIDER_SNAPSHOT_FIELDS } from "./providers.ts";
import { STORAGE_VIEW } from "./storageBackend.ts";
import { ENCRYPTION_VIEW } from "./vaultEncryption.ts";
import {
  APPROVALS,
  BOARD_SUMMARY,
  ENTRY,
  EXCHANGE_RATES_STATUS,
  FOLDER,
  ID,
  MAX_TREE_ENTRIES,
  MY_COLORS,
  NAME,
  RECENT_VAULT,
  REMOVED,
  SUMMARIES,
  TIME,
  TREE_ENTRY,
  UPDATE_STATUS,
  VAULT_HEALTH,
  WHATS_NEW,
  WINDOWS_STATE,
  WORKING,
} from "./coreAppEntries.ts";

/**
 * The app as the `app` topic first sends it, and as `app.state` answers: the open vault (or
 * null) with its tree, the vaults opened before, this device's settings and everything the
 * screens draw from.
 */
export const APP_SNAPSHOT = object({
  vault: nullable(
    object({
      id: ID,
      name: NAME,
      path: FOLDER,
      // How long the vault keeps every change (retention.ts); absent from an older core.
      retention: optional(oneOf(RETENTION_CHOICES)),
      // The vault's brand colors, in their order (brandColor.ts, #221); absent from an older core.
      brandColors: optional(BRAND_COLORS),
      railLayout: optional(nullable(list(text({ max: 64 }), { max: 50 }))), // ADR-0465, railLayout.ts
      // The vault's templates, by name (template.ts, #228); absent from an older core.
      templates: optional(TEMPLATES),
      // The vault's style presets, by name (stylePreset.ts, #223); absent from an older core.
      stylePresets: optional(STYLE_PRESETS),
      // The board last shown in this vault, or null for Home (`app.board.shown`); older cores omit it.
      board: optional(nullable(text({ max: 26, pattern: BOARD_ID_PATTERN }))),
      // The boards shown lately in this vault, newest first (ADR-0279); absent from an older core.
      recentBoards: optional(list(text({ max: 26, pattern: BOARD_ID_PATTERN }), { max: 12 })),
    }),
  ),
  entries: list(TREE_ENTRY, { max: MAX_TREE_ENTRIES }),
  recent: list(RECENT_VAULT, { max: 1_000 }),
  defaultLocation: FOLDER,
  person: text({ max: MAX_NAME }),
  summaries: SUMMARIES,
  removed: REMOVED,
  agentEndpoint: nullable(text({ max: 2_048 })),
  // Whether the endpoint is on a port other than its usual one (ADR-0684); absent from an older core.
  agentEndpointMoved: optional(boolean()),
  folderDialog: boolean(),
  approvals: APPROVALS,
  preferences: PREFERENCES,
  exchangeRates: optional(EXCHANGE_RATES_STATUS),
  // The plugins in effect here (ADR-0357) and Code Mode's pause (#3429); absent from an older core.
  plugins: optional(PLUGINS_VIEW),
  ...CODE_MODE_SNAPSHOT_FIELDS,
  // The person's custom colors, newest first (#219); absent from an older core.
  colors: optional(MY_COLORS),
  // The pen's presets and its pressure switch, on this device (#1100); absent from an older core.
  penPresets: optional(PEN_PRESETS),
  // The models the person added, never with a key (#926); absent from an older core.
  models: optional(AGENT_MODELS),
  // The model the Ask an agent bar asks (#1440), null with no model; absent from an older core.
  defaultModel: optional(nullable(AGENT_MODEL_ID)),
  // The providers set up, never with a key, and what to tell of carrying older models over.
  ...PROVIDER_SNAPSHOT_FIELDS,
  // Where the core keeps their keys, which Settings says (#1439); absent from an older core.
  keyStore: optional(oneOf(KEY_STORE_KINDS)),
  // Whether those keys wait in an encrypted file for the person's passphrase (#1462).
  keysLocked: optional(boolean()),
  // Whether that file exists, so a first unlock asks for a new passphrase twice (#1538).
  keysFileMade: optional(boolean()),
  // The open vault's storage backends, never with a credential or key (#1424); null with no vault.
  storage: optional(nullable(STORAGE_VIEW)),
  // The open vault's sealing: plain, being sealed or sealed, how far; no key (#1484); or null.
  encryption: optional(nullable(ENCRYPTION_VIEW)),
  version: text({ max: 64 }),
  opening: nullable(NAME),
  health: VAULT_HEALTH,
  // Whether Windows started the app again after it (#1276); absent from an older core.
  crash: nullable(object({ startedAt: TIME, restarted: optional(boolean()) })),
  working: WORKING,
  whatsNew: nullable(WHATS_NEW),
  update: UPDATE_STATUS,
  lostVault: nullable(FOLDER),
  closeAsked: boolean(),
  // Absent from an older core (#246, ADR-0269).
  windows: optional(WINDOWS_STATE),
});

/**
 * The data of a `vault.snapshot` event: the open vault's tree, what each board holds, what was
 * deleted and can come back, the boards agents work on, and how it is keeping.
 */
export const VAULT_SNAPSHOT = object({
  vault: ID,
  entries: list(TREE_ENTRY, { max: MAX_TREE_ENTRIES }),
  summaries: SUMMARIES,
  removed: REMOVED,
  working: WORKING,
  health: VAULT_HEALTH,
});

/**
 * The data of a `vault.tree` event: the vault's tree after a change.
 */
export const VAULT_TREE = object({ entries: list(TREE_ENTRY, { max: MAX_TREE_ENTRIES }) });

/**
 * The data of a `vault.summary` event: one board's summary after its blocks changed.
 */
export const VAULT_SUMMARY = object({ board: ID, summary: BOARD_SUMMARY });

/**
 * The data of a `vault.preview` event: a board of the vault has a new preview picture, painted in
 * the background (#160, ADR-0280), so a card showing the board reads it again.
 */
export const VAULT_PREVIEW = object({ board: ID });

/**
 * The data of a `vault.removed` event: what can still come back, after a removal or a restore.
 */
export const VAULT_REMOVED = object({ removed: REMOVED });

/**
 * The data of a `vault.health` event: how the vault is keeping, after that changed.
 */
export const VAULT_HEALTH_CHANGED = object({ health: VAULT_HEALTH });

/**
 * The data of a `boards.working` event: the boards agents work on now.
 */
export const BOARDS_WORKING = object({ boards: WORKING });

/**
 * The data of an `agent.approvals` event: every agent waiting or whose request expired.
 */
export const AGENT_APPROVALS = object({ approvals: APPROVALS });

/**
 * The data of a `vault.shown` event: the vault the window now shows, which the shell host reads
 * to keep track of which window holds which vault.
 */
export const VAULT_SHOWN = object({ id: ID });

/**
 * The app as a whole, typed from `APP_SNAPSHOT`.
 */
export type AppSnapshotView = InferReadonly<typeof APP_SNAPSHOT>;

/**
 * The open vault as its topic first sends it, typed from `VAULT_SNAPSHOT`.
 */
export type VaultSnapshotView = InferReadonly<typeof VAULT_SNAPSHOT>;

/**
 * What a tree edit answers (making, renaming, moving, removing or restoring a project or a
 * board): the tree after it, the entry it made (or null), and a new board's document (or null).
 */
export const TREE_CHANGE = object({
  entries: list(TREE_ENTRY, { max: MAX_TREE_ENTRIES }),
  created: nullable(ENTRY),
  board: nullable(ID),
  /**
   * The removal a delete kept, by its id, so Undo restores exactly that one (#1194); null when
   * the delete was too large to keep, and left out by every other tree edit.
   */
  removal: optional(nullable(text({ max: 100 }))),
});

/**
 * What a tree edit answers, typed from `TREE_CHANGE`.
 */
export type TreeChangeView = InferReadonly<typeof TREE_CHANGE>;
