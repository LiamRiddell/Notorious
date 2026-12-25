/**
 * @module
 * The history plugin's commands (#453, #454, #456, ADR-0244, ADR-0245, ADR-0378): restoring a
 * board to a point of its history and undoing one writer's changes since a time, each with its
 * plan, and listing what others changed since a point (#4348, ADR-0712), which an agent and the
 * person call and the core answers; the three app commands on the mark of where the
 * person last looked (#4330, ADR-0719); and the History panel's three view commands, which the page
 * runs. They are data only, read by the core, its MCP gateway and the page alike, so this file
 * imports nothing but the command interface. The inputs the core's answer reads
 * (`BOARD_RESTORE_INPUT`, `WRITER_UNDO_INPUT`, `CHANGED_LIST_INPUT`) are the core's
 * (`@notorious/commands`), as the board's change log, the history worker that reads it and the
 * person's own undo are.
 */
import {
  type AppCommand,
  BOARD_RESTORE_INPUT,
  CHANGED_LIST_ANSWER,
  CHANGED_LIST_INPUT,
  type CommandPlugin,
  LOOK_CLEAR_INPUT,
  LOOK_INPUT,
  LOOK_RESTORE_INPUT,
  number,
  object,
  type Schema,
  SHOWN_INPUT,
  type VaultCommand,
  type ViewCommand,
  WRITER_UNDO_INPUT,
} from "@notorious/commands";

/**
 * The input of `app.history.view`: the point of the board's history to show, as an index into its
 * changes in the order they were made, -1 for before the first.
 */
export const HISTORY_VIEW_INPUT = object({
  index: number({ min: -1, max: Number.MAX_SAFE_INTEGER, whole: true }),
});

/**
 * An input-less command's input.
 */
const NOTHING = object({});

/**
 * Builds one of the board's vault commands: it names one board, so an agent scoped to that board
 * is offered it (`boardScoped`), and it writes unless it only plans or lists. `output` is what its
 * tool answers, for one that says so.
 */
function boardVault<Input>(
  name: string,
  title: string,
  description: string,
  input: Schema<Input>,
  effect: "read" | "write",
  output?: Schema<unknown>,
): VaultCommand<Input> {
  return {
    kind: "vault",
    name,
    title,
    description,
    effect,
    input,
    boardScoped: true,
    ...(output === undefined ? {} : { output }),
  };
}

/**
 * Builds a view command from its parts.
 */
function view<Input>(
  name: string,
  title: string,
  description: string,
  input: Schema<Input>,
): ViewCommand<Input> {
  return { kind: "view", name, title, description, effect: "write", input };
}

/**
 * Restoring a board and undoing one writer's changes, each with its plan, and listing what others
 * changed, in the order the tool list shows them.
 */
export const HISTORY_VAULT_COMMANDS: readonly VaultCommand[] = Object.freeze([
  boardVault(
    "vault.board.restore.plan",
    "Plan restoring a board",
    "Answers what restoring a board to a point in its history would do, without changing " +
      "it: the change it goes back to (`point`, -1 for before the first change), how many " +
      "blocks and connectors it would add, change and remove, and whether there is " +
      "`nothing` to do. Name the point by `index` (a change's number in the board's " +
      "history, from 0) or by `time` (milliseconds since 1970, the last change made by " +
      "then), one of them. A point outside the history is moved to its edge and `clamped` " +
      "says so.",
    BOARD_RESTORE_INPUT,
    "read",
  ),
  boardVault(
    "vault.board.restore",
    "Restore this version",
    "Puts a board back as it was at a point in its history, as one new change by whoever " +
      "asks (or two when it puts tags back on a block it brings back), with a note naming " +
      "the point, so history is never rewritten and Undo takes the restore back. Name the " +
      "point by `index` or by `time`, one of them, as `vault.board.restore.plan` does; " +
      "plan first to see what it would change. A block another writer holds a lock on, " +
      "that the restore would change, refuses the whole restore. Answers what was added, " +
      "changed and removed, or why the board refused.",
    BOARD_RESTORE_INPUT,
    "write",
  ),
  boardVault(
    "vault.board.writer.undo.plan",
    "Plan undoing an author's changes",
    "Answers what undoing one writer's changes on a board since a time would do, without " +
      "changing it: how many of the board's changes made since then (`span`) were theirs " +
      "(`changes`), and how many blocks and connectors it would put back, with how many " +
      "stay as they are (`kept`) because another writer changed them since. Name the " +
      "writer by `kind` (person or agent) and the exact `name`; a look-alike name is " +
      "another writer. `since` is milliseconds since 1970; a time before the board's first " +
      "change takes in the whole history and after its last takes in nothing, and " +
      "`clamped` says so.",
    WRITER_UNDO_INPUT,
    "read",
  ),
  boardVault(
    "vault.board.writer.undo",
    "Undo an author's changes",
    "Takes one writer's changes on a board since a time back off it, keeping everyone " +
      "else's work, as one new change by whoever asks (or two when it puts tags back on a " +
      "block it brings back), with a note naming the writer and the time, so Undo takes it " +
      "back. Each part the writer changed goes back to what it was before, unless another " +
      "writer changed that part since; those stay as they are. Plan first with " +
      "`vault.board.writer.undo.plan`. A block another writer holds a lock on, that the " +
      "undo would change, refuses the whole undo. Answers what was put back and kept, or " +
      "why the board refused.",
    WRITER_UNDO_INPUT,
    "write",
  ),
  boardVault(
    "vault.board.changed.list",
    "List what others changed",
    "Lists what others changed on a board since a point. Takes the board and the `point` an " +
      "earlier answer gave. Answers the changes newest first, one for each writer and block or " +
      "line, with the total, a count for each writer and the board's present point. Your own " +
      "changes are left out. Without a point it answers the present point and no changes: keep " +
      "it and send it next time. For more than one page, send the first answer's `point` as " +
      "`until` and move `from` on. If the board doesn't hold the point, read the board again " +
      "and start from a new point.",
    CHANGED_LIST_INPUT,
    "read",
    CHANGED_LIST_ANSWER,
  ),
]);

/**
 * Builds a command on the mark of where the person last looked. An `app` command, so no agent is
 * offered one or may run one.
 */
function look<Input>(
  name: string,
  title: string,
  description: string,
  input: Schema<Input>,
): AppCommand<Input> {
  return { kind: "app", name, title, description, effect: "write", input };
}

/**
 * The commands on the mark of where the person last looked at a board, which the core runs. Each
 * answers `since`, the point their list of changes starts at, or null when nothing is listed.
 */
export const HISTORY_LOOK_COMMANDS: readonly AppCommand[] = Object.freeze([
  look(
    "app.history.look",
    "Say the person is at a board",
    "Tells the device the person opened a board, touched it or left it, which moves the mark of " +
      "where they last looked. The window's own signs: never in the vault, not for agents.",
    LOOK_INPUT,
  ),
  look(
    "app.history.look.clear",
    "Clear what changed since I last looked",
    "Moves the person's mark on a board to the `point` their list was read at, so nothing before " +
      "it is listed again. Changes made after it stay listed. The person's own: not for agents.",
    LOOK_CLEAR_INPUT,
  ),
  look(
    "app.history.look.restore",
    "Bring back what I cleared",
    "Takes back the last clearing of a board since it was opened. Does nothing when there is " +
      "none. The person's own: not for agents.",
    LOOK_RESTORE_INPUT,
  ),
]);

/**
 * The History panel's view commands, which the page runs.
 */
export const HISTORY_VIEW_COMMANDS: readonly ViewCommand[] = Object.freeze([
  view(
    "app.history.toggle",
    "Show or hide the History panel",
    "Opens the board's side panel on History (one lane per writer, newest first), or closes it " +
      "when it is already showing. Opening it closes Activity. Closing it also returns the " +
      "board from any past moment being viewed.",
    SHOWN_INPUT,
  ),
  view(
    "app.history.view",
    "View the board as it was",
    "Shows the board as it was after the change at `index` of its history (-1 for before the " +
      "first change), read only, until app.history.back. Opens the History panel. Says why and " +
      "does nothing for a point the history does not hold. Nothing on the board changes.",
    HISTORY_VIEW_INPUT,
  ),
  view(
    "app.history.back",
    "Back to now",
    "Leaves the past moment the board is viewing and shows the board as it is now. Does nothing " +
      "when the board is not viewing the past.",
    NOTHING,
  ),
]);

/**
 * What the history plugin hands the command registry of every process (ADR-0364).
 */
export const HISTORY_COMMANDS: CommandPlugin = Object.freeze({
  plugin: "history",
  commands: Object.freeze([
    ...HISTORY_VAULT_COMMANDS,
    ...HISTORY_LOOK_COMMANDS,
    ...HISTORY_VIEW_COMMANDS,
  ]),
});
