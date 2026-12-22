/**
 * @module
 * The core's side of Home's commands (#1732, ADR-0446). `app.home.view` and `app.home.sort` keep
 * the open vault's Home choice on this device, in the device state under `home.choices`, by vault
 * id, at most `MAX_HOME_VAULTS` vaults, the longest unchanged one let go first; each answers the
 * vault's choice as it now is. `app.board.details` answers one board of the open vault as the
 * board details dialog shows it, read from the tree and the board's summary; a board the vault
 * does not hold is refused as missing, the same way whether or not it exists elsewhere.
 */
import {
  type BoardDetails,
  type BoardLinkAnswer,
  type BoardWindowAnswer,
  formatBoardAddress,
  HOME_CHOICES,
  HOME_DEFAULTS,
  type HomeChoice,
  type HomeChoices,
  type HomeChosen,
  MAX_HOME_VAULTS,
} from "@notorious/protocol";
import { check, ownField } from "@notorious/validation";
import { InvalidOperationError, NotFoundError } from "@notorious/validation/errors";
import type { DeviceState } from "./deviceState.ts";
import type { TreeEntry } from "@notorious/model";
import type { BoardSummary } from "./boardSummary.ts";

/**
 * Home's commands, by name.
 */
export const HOME_COMMAND_NAMES: ReadonlySet<string> = new Set([
  "app.home.view",
  "app.home.sort",
  "app.board.details",
  "app.board.open_in_new_window",
  "app.board.copy_link",
]);

/**
 * Whether `name` is one of Home's commands.
 */
export function isHomeCommand(name: string): boolean {
  return HOME_COMMAND_NAMES.has(name);
}

/**
 * What the commands read: the device state, the vault the window shows, and its tree and summaries.
 */
export interface HomeHost {
  readonly state: DeviceState;
  readonly vault: string | null;
  readonly boards: () => Promise<{
    readonly entries: readonly TreeEntry[];
    readonly summaries?: Readonly<Record<string, BoardSummary>>;
  }>;
}

/**
 * Crockford's base32 alphabet, which a document id's time is written in.
 */
const ULID_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/**
 * When a document was made, from its id's first ten characters, or null.
 */
export function madeAtOf(documentId: string): string | null {
  let time = 0;
  for (const character of documentId.slice(0, 10)) {
    const digit = ULID_ALPHABET.indexOf(character);
    if (digit < 0) return null;
    time = time * 32 + digit;
  }
  return Number.isSafeInteger(time) && documentId.length === 26
    ? new Date(time).toISOString()
    : null;
}

/**
 * What one of Home's commands answers: the vault's Home choice, or one board's details.
 */
export type HomeAnswer = HomeChosen | BoardDetails | BoardLinkAnswer | BoardWindowAnswer;

/**
 * Runs one of Home's commands for the window `host` reads.
 */
export async function runHomeCommand(
  name: string,
  input: unknown,
  host: HomeHost,
): Promise<HomeAnswer> {
  const vault = host.vault;
  if (vault === null) {
    throw new InvalidOperationError({ code: "core.vault-closed", message: "no vault is open" });
  }
  if (name === "app.board.details") return detailsOf(String(ownField(input, "board")), host);
  if (name === "app.board.open_in_new_window" || name === "app.board.copy_link") {
    const board = String(ownField(input, "board"));
    await entryOf(board, host);
    if (name === "app.board.open_in_new_window") return { board, window: "here" };
    // The board's id has been read against the tree, so it forms an address.
    return { board, link: formatBoardAddress(board) ?? "" };
  }
  // The schema has checked the fields; each command changes the ones it names.
  const change: Partial<Record<keyof HomeChoice, unknown>> = name === "app.home.view"
    ? { view: ownField(input, "view") }
    : { sort: ownField(input, "sort"), starredOnly: ownField(input, "starredOnly") === true };
  const choices = await choicesOf(host.state);
  const read = check(HOME_CHOICES, { [vault]: { ...choices[vault], ...change } });
  const chosen = read.ok ? read.value[vault] ?? {} : {};
  await host.state.keep("home.choices", null, JSON.stringify(withChoice(choices, vault, chosen)));
  return { ...HOME_DEFAULTS, ...chosen };
}

/**
 * Every vault's choice kept on this device; none when nothing that reads is kept.
 */
async function choicesOf(state: DeviceState): Promise<HomeChoices> {
  const text = (await state.read(null)).values["home.choices"];
  if (text === undefined) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    // The device state checked the text when it kept it; a value that no longer reads is none.
    if (!(error instanceof SyntaxError)) throw error;
    return {};
  }
  const read = check(HOME_CHOICES, parsed);
  return read.ok ? read.value : {};
}

/**
 * `choices` with `vault`'s set to `chosen`, last, within the bound: the vault changed longest
 * ago goes first.
 */
export function withChoice(
  choices: HomeChoices,
  vault: string,
  chosen: HomeChoice,
): Record<string, HomeChoice> {
  const others = Object.entries(choices).filter(([id]) => id !== vault);
  const kept = others.slice(Math.max(0, others.length - (MAX_HOME_VAULTS - 1)));
  return Object.fromEntries([...kept, [vault, chosen]]);
}

/**
 * The tree entry of board `board` in the open vault, or a refusal as missing: the same words
 * whether the board is gone, deleted, in another vault or was never one.
 */
function boardEntry(board: string, entries: readonly TreeEntry[]): TreeEntry {
  const entry = entries.find((one) => one.kind === "board" && one.documentId === board);
  if (entry === undefined) {
    throw new NotFoundError({
      code: "core.board-missing",
      message: `no board ${board.slice(0, 64)}`,
      context: { what: "board" },
    });
  }
  return entry;
}

/**
 * Checks that the open vault holds board `board`, as a command that names one first does.
 */
async function entryOf(board: string, host: HomeHost): Promise<TreeEntry> {
  return boardEntry(board, (await host.boards()).entries);
}

/**
 * Board `board`'s details, or a refusal as missing for a board the open vault does not hold.
 */
async function detailsOf(board: string, host: HomeHost): Promise<BoardDetails> {
  const { entries, summaries } = await host.boards();
  const entry = boardEntry(board, entries);
  const project = entries.find((one) => one.id === entry.parent)?.name ?? null;
  const summary = summaries !== undefined && Object.hasOwn(summaries, board)
    ? summaries[board]
    : undefined;
  return {
    board,
    name: entry.name,
    project,
    madeAt: madeAtOf(board),
    editedAt: summary?.editedAt ?? null,
    blocks: summary?.blocks ?? 0,
    notes: summary?.notes ?? 0,
    folder: `docs/${board}`,
  };
}
