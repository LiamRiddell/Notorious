/**
 * @module
 * A vault's plugin floors as its worker answers them (ADR-0408 §1 and §4): each floor by plugin,
 * as the board pool sends them with a board's open, and the plugins whose floor's window is open,
 * as the content views send them with a content document's open.
 */
import { BOARD_ID_PATTERN } from "@notorious/protocol";
import { boolean, list, number, object, text } from "@notorious/validation";

/**
 * The ids of the documents with chunks held back on this device, as the vault worker answers
 * `vault.held`: at most 1,000, each a document id.
 */
export const HELD_DOCUMENTS = list(text({ min: 26, max: 26, pattern: BOARD_ID_PATTERN }), {
  max: 1_000,
});

/**
 * The plugin floors that count in a vault's ledger, as the vault worker answers them: the ledger's
 * own bounds on a plugin's name and a data version.
 */
export const FLOORS = list(
  object({
    plugin: text({ max: 40, pattern: /^[a-z][A-Za-z]{0,39}$/ }),
    version: number({ min: 1, max: 1_000_000, whole: true }),
    window: boolean(),
  }),
  { max: 200 },
);

/**
 * A vault's plugin floors by plugin, as the board pool sends them, and the plugins whose floor's
 * window is open (ADR-0408 §4): steps of their data expand only and plans write both shapes.
 */
export class VaultFloors extends Map<string, number> {
  readonly open: ReadonlySet<string>;

  constructor(rows: readonly { plugin: string; version: number; window: boolean }[] = []) {
    super(rows.map((row) => [row.plugin, row.version]));
    this.open = new Set(rows.filter((row) => row.window).map((row) => row.plugin));
  }
}
