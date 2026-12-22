/**
 * @module
 * What a reloaded page opens with besides what the core keeps (#1275, ADR-0324). The core
 * already keeps the vault, the board shown and its camera across a reload (`shownBoard.ts`,
 * `cameraKeeper.ts`); the selection and the open panel are the page's own, so the watchdog
 * (`pageWatchPart.ts`) writes them to the window's session storage with every beat. A board that
 * opens within two minutes of the last beat takes them back once: the blocks still on it are
 * selected, and the panel opens. Session storage is this window's alone and goes with it, so
 * nothing reaches a vault. While no board is shown, the Settings section or Home's scroll is kept the
 * same way under its own key (`pageKeepScreen.ts`).
 *
 * This file is the first script's part: what was kept is read here through its schema, so the
 * second script, which carries no validation library of its own, never trusts it unread.
 *
 * ```mermaid
 * flowchart LR
 *   BEAT["every beat"] --> WRITE["the view: board, selection, panel, when"]
 *   WRITE --> STORE[("session storage")]
 *   STORE --> OPEN["the board opens: readKept, through its schema"]
 *   OPEN --> SELECT["the blocks still there are selected"]
 *   OPEN --> PANEL["the panel opens"]
 * ```
 */
import { check, list, number, object, oneOf, text } from "@notorious/validation";
import {
  KEPT_PANELS,
  type KeptPanel,
  MAX_KEPT_SELECTION,
  PAGE_KEPT_FOR_MS,
} from "@notorious/protocol/pageWatch";

/**
 * A view as it is kept: the board, its selection and its open panel.
 */
export interface KeptView {
  readonly board: string;
  readonly selection: readonly string[];
  readonly panel: KeptPanel;
}

/**
 * Builds the schema a kept view is read through.
 */
function buildSchema() {
  return object({
    board: text({ min: 1, max: 200 }),
    selection: list(text({ min: 1, max: 200 }), { max: MAX_KEPT_SELECTION }),
    panel: oneOf(KEPT_PANELS),
    at: number({ min: 0, max: Number.MAX_SAFE_INTEGER }),
  });
}

/**
 * The schema, built the first time a kept view is read.
 */
let schema: ReturnType<typeof buildSchema> | null = null;

/**
 * `value`, as the watchdog read it from session storage, when it is a kept view of `board`
 * kept within `PAGE_KEPT_FOR_MS` of `now`; anything else is null.
 */
export function readKept(value: unknown, board: string, now: number): KeptView | null {
  schema ??= buildSchema();
  const read = check(schema, value, "kept");
  if (!read.ok || read.value.board !== board) return null;
  const age = now - read.value.at;
  return age < 0 || age > PAGE_KEPT_FOR_MS ? null : read.value;
}
