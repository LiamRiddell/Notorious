/**
 * @module
 * The plugins as the page is told them, in every app snapshot (ADR-0357).
 */
import type { InferReadonly } from "@notorious/validation";
import { BOARD_ID_PATTERN } from "./collaboration.ts";
import { boolean, dictionary, list, object, oneOf, optional, text } from "./schema.ts";

/**
 * The most plugins a snapshot names: the table's, with room for flags a later build adds.
 */
export const MAX_PLUGINS = 100;

/**
 * A plugin's name as the snapshot carries it.
 */
const PLUGIN_NAME = /^[a-z][A-Za-z]{0,39}$/;

/**
 * The most held features a snapshot names: the feature table's, with room for a later build's.
 */
export const MAX_FEATURES = 200;

/**
 * A feature's id as the snapshot carries it: its plugin's name, a dot and the feature's name
 * (ADR-0421).
 */
const FEATURE_NAME = /^[a-z][A-Za-z]{0,39}\.[a-z][A-Za-z]{0,39}$/;

/**
 * Why a board left a plugin's data as it was (#1562, #1572): its stored version is newer than this
 * build knows, a step this build needs is missing, or a step threw. The board is untouched.
 */
export const PLUGIN_LEFT_REASONS = ["newer", "missing", "failed"] as const;

/**
 * A plugin's data a board left as it was, as the page is told it (#1572): the plugin and why.
 * Nothing of the board's text or what a step threw is in it.
 */
export const PLUGIN_LEFT = object({
  plugin: text({ max: 40, pattern: PLUGIN_NAME }),
  reason: oneOf(PLUGIN_LEFT_REASONS),
});

/**
 * A plugin's data left as it was, typed from `PLUGIN_LEFT`.
 */
export type PluginLeftView = InferReadonly<typeof PLUGIN_LEFT>;

/**
 * The plugins as the page is told them (ADR-0357): each flag's effective value by name, the names
 * a developer's environment value pins, which Labs shows locked, and the names something open on
 * the device needs on, which Labs shows locked on (ADR-0362: encryption while an encrypted vault is
 * open; absent from an older core), the plugins whose data a board left as it was (#1572), and the
 * unreleased plugins held back (ADR-0403).
 * The flags are the `@notorious/plugins` table's; the protocol knows only their shape, so a name
 * from a newer or older core is carried and the page ignores one it has no row for.
 */
export const PLUGINS_VIEW = object({
  enabled: dictionary(boolean(), { max: MAX_PLUGINS, names: PLUGIN_NAME }),
  pinned: list(text({ max: 40, pattern: PLUGIN_NAME }), { max: MAX_PLUGINS }),
  required: optional(list(text({ max: 40, pattern: PLUGIN_NAME }), { max: MAX_PLUGINS })),
  /**
   * The plugins whose data a board open on the device left as it was (#1572), each once with why,
   * for the calm banner that says the work is safe; left out when there are none.
   */
  left: optional(list(PLUGIN_LEFT, { max: MAX_PLUGINS * PLUGIN_LEFT_REASONS.length })),
  /**
   * The unreleased plugins the core holds back (ADR-0403): Labs leaves them out and a block of
   * their kind is drawn as a feature that is not released yet. Absent from an older core, and
   * empty when a development run's switch opens them.
   */
  unreleased: optional(list(text({ max: 40, pattern: PLUGIN_NAME }), { max: MAX_PLUGINS })),
  /**
   * The plugins this build runs below the floor of the vault the window shows (ADR-0408 §1), read
   * by the core from the vault's ledger: a block of each is drawn as the placeholder that asks for
   * the update. Absent from an older core, and left out when no plugin is below its floor.
   */
  outdated: optional(list(text({ max: 40, pattern: PLUGIN_NAME }), { max: MAX_PLUGINS })),
  /**
   * The ids of the boards (documents) whose edits on this device wait for a plugin update
   * (#3564, ADR-0408): the page says so on each, calmly, and the work is safe in the vault. Absent
   * from an older core, and left out when no chunk is held; at most 1,000.
   */
  held: optional(list(text({ min: 26, max: 26, pattern: BOARD_ID_PATTERN }), { max: 1_000 })),
  /**
   * The features inside released plugins the core holds back (ADR-0421): the page drops their
   * rows, controls and choices. Absent from an older core, and an empty list when a development
   * run's switch opens them.
   */
  features: optional(object({
    unreleased: list(text({ max: 81, pattern: FEATURE_NAME }), { max: MAX_FEATURES }),
  })),
});

/**
 * The plugins, typed from `PLUGINS_VIEW`.
 */
export type PluginsView = InferReadonly<typeof PLUGINS_VIEW>;
