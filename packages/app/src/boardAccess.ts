/**
 * @module
 * Whether the board on screen can be written, and why not (#237, ADR-0109): the core stopped
 * answering, the board was made by a newer Notorious, or its vault can't be reached or written.
 * A read-only board opens with a banner naming the reason and the fix; selecting, finding,
 * copying, zooming and following still work, and the first drag or keystroke that would change
 * it says the reason once. Pure, so every reason is tested without a screen.
 *
 * ```mermaid
 * flowchart LR
 *   CORE["core answering?"] -->|"no"| DISCONNECTED["core_disconnected"]
 *   CORE -->|"yes"| VAULT{"vault format newer?"}
 *   VAULT -->|"yes"| NEWERVAULT["newer_vault"]
 *   VAULT -->|"no"| NEWER{"board newer?"}
 *   NEWER -->|"yes"| NEWERFORMAT["newer_format"]
 *   NEWER -->|"no"| REACH{"vault reach"}
 *   REACH -->|"moved"| MOVED["vault_moved"]
 *   REACH -->|"denied"| DENIED["folder_read_only"]
 *   REACH -->|"ok"| WRITABLE["writable"]
 * ```
 */
import type { MenuSections } from "./blocks/selectionMenu.ts";
import { FILTER_ID } from "./blocks/selectionFilter.ts";
import { translate } from "./language.ts";
import type { VaultHealth } from "./types.ts";
import { PAGE_REGISTRY } from "./pageCommands/pageCommands.ts";

/**
 * Why a board can't be written, in the order they are told when several hold at once.
 */
export const READ_ONLY_REASONS = [
  "core_disconnected",
  "newer_format",
  "newer_vault",
  "vault_moved",
  "folder_read_only",
  "viewing_past",
] as const;

/**
 * One reason a board can't be written.
 */
export type ReadOnlyReason = (typeof READ_ONLY_REASONS)[number];

/**
 * What decides whether the board on screen can be written.
 */
export interface AccessState {
  /**
   * The open vault's health, as the core last reported it; undefined before the first report.
   */
  readonly health: VaultHealth | undefined;
  /**
   * Whether the core answers the page.
   */
  readonly coreConnected: boolean;
  /**
   * Whether the core refused to open the board as one made by a newer Notorious.
   */
  readonly newerFormat: boolean;
  /**
   * The board on screen, so the vault's health can say it was migrated past this build while it
   * was open (ADR-0304).
   */
  readonly board?: string;
  /**
   * Whether the board shows a past moment of its history (#453), which no edit can change.
   */
  readonly viewingPast?: boolean;
}

/**
 * Why the board can't be written now, or null when it can. The core stopping comes first, since
 * nothing else can be fixed until it answers; then a newer board, which no fix here opens; then
 * the vault.
 */
export function readOnlyReason(state: AccessState): ReadOnlyReason | null {
  if (!state.coreConnected) return "core_disconnected";
  // A vault a newer build wrote shuts every board in it, so it is told before any one board.
  if (state.health?.newerVault === true) return "newer_vault";
  if (state.newerFormat || migratedPast(state)) return "newer_format";
  if (state.health?.newerTree === true) return "newer_vault";
  const reach = state.health?.reach;
  if (reach === "moved") return "vault_moved";
  if (reach === "denied") return "folder_read_only";
  return state.viewingPast === true ? "viewing_past" : null;
}

/**
 * Whether the vault's health names the board on screen as one another device migrated to a
 * schema newer than this build reads (ADR-0304).
 */
function migratedPast(state: AccessState): boolean {
  return state.board !== undefined && state.health?.newerBoards?.includes(state.board) === true;
}

/**
 * The words for a read-only board: the banner's title and line (the fix, where there is one),
 * and the short refusal a drag or a keystroke shows once.
 */
export interface ReadOnlyWords {
  readonly title: string;
  readonly description: string;
  readonly refusal: string;
}

/**
 * The word of the action a newer board's or vault's banner offers, Update, which gets the release
 * that opens it; said here with the banner's other words, in the slice they share.
 */
export function readOnlyUpdateWord(): string {
  return translate("ro.update");
}

/**
 * The words for `reason`, naming the vault `vault`.
 */
export function readOnlyWords(
  reason: ReadOnlyReason,
  vault: string,
): ReadOnlyWords {
  // Each reason names itself, then the fix where there is one, then the short line a refused
  // write says.
  switch (reason) {
    case "core_disconnected":
      return {
        title: translate("ro.dis.title"),
        description: translate("ro.dis.desc"),
        refusal: translate("ro.dis.no"),
      };
    case "newer_format":
      return {
        title: translate("ro.newer.title"),
        description: translate("ro.newer.desc"),
        refusal: translate("ro.newer.no"),
      };
    case "newer_vault":
      return {
        title: translate("ro.vault.title"),
        description: translate("ro.vault.desc"),
        refusal: translate("ro.vault.no"),
      };
    case "vault_moved":
      return {
        title: translate("ro.moved.title", { vault }),
        description: translate("ro.moved.desc"),
        refusal: translate("ro.moved.no", { vault }),
      };
    case "folder_read_only":
      return {
        title: translate("ro.denied.title", { vault }),
        description: translate("ro.denied.desc"),
        refusal: translate("ro.denied.no", { vault }),
      };
    case "viewing_past":
      return {
        title: translate("ro.past.title"),
        description: translate("ro.past.desc"),
        refusal: translate("ro.past.no"),
      };
  }
}

/**
 * The menu rows a read-only board keeps: the ones that only read it or change the view.
 */
export const READ_ONLY_ROWS: ReadonlySet<string> = new Set([
  FILTER_ID,
  "copy",
  "copy-image",
  "copy-link",
  "copy-style",
  "select-all",
  "fit",
  "zoom-100",
  "export",
  "shortcuts",
]);

/**
 * `sections` with only the rows a read-only board keeps, and no section left empty.
 */
export function readOnlyMenu(sections: MenuSections): MenuSections {
  return sections
    .map((rows) => rows.filter((row) => READ_ONLY_ROWS.has(row.id)))
    .filter((rows) => rows.length > 0);
}

/**
 * The board commands a read-only board still runs when the page's registry does not say what a
 * command does: the selection's, reading blocks, flows and relationships, checking a connection,
 * finding overlaps, and copying blocks or a style.
 */
const READ_ONLY_COMMANDS: ReadonlySet<string> = new Set([
  "board.block.read",
  "board.flow.read",
  "board.graph.read",
  "board.connector.check",
  "board.block.overlaps",
  "board.blocks.copy",
  "board.style.copy",
  "board.block.info",
  "board.note.read",
]);

/**
 * Whether `command` runs on a read-only board (ADR-0406 §6). A command the page's registry knows
 * runs when it declares it only reads, whatever its prefix, so a plugin's write named outside
 * `board.` is refused too; one it does not know runs only when it is a selection's or one of the
 * reading commands above. Every other command changes the board and is refused before it is sent.
 */
export function readsOnly(
  command: string,
  effectOf: (name: string) => "read" | "write" | undefined = () => undefined,
): boolean {
  const effect = effectOf(command);
  if (effect !== undefined) return effect === "read";
  return command.startsWith("board.selection.") || READ_ONLY_COMMANDS.has(command);
}

/**
 * Whether `command` runs on a read-only board, as the page's registry declares what it does.
 */
export function pageReadsOnly(command: string): boolean {
  return readsOnly(command, (name) => PAGE_REGISTRY.get(name)?.effect);
}
