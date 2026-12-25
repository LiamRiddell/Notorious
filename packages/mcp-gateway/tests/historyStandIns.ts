/**
 * @module
 * Stand-ins for the history plugin's five board commands (`vault.board.restore`, its plan,
 * `vault.board.writer.undo`, its plan and `vault.board.changed.list`), which its package declares and the app composes
 * (`@notorious/plugin-history`, ADR-0378). No package under `packages/` imports a plugin package,
 * so the gateway's tests hand its registry these, made from the inputs the core owns; the core's
 * answer to each is the core's, and the plugin's own commands are tested in its package and
 * through the app's composition.
 */
import {
  BOARD_RESTORE_INPUT,
  CHANGED_LIST_ANSWER,
  CHANGED_LIST_INPUT,
  type CommandPlugin,
  type CommandRegistry,
  createRegistry,
  type VaultCommand,
  WRITER_UNDO_INPUT,
} from "@notorious/commands";

/**
 * One board command that reads `input`, offered to an agent scoped to the board.
 */
function board(
  name: string,
  input: VaultCommand["input"],
  effect: "read" | "write",
): VaultCommand {
  return { kind: "vault", name, title: name, description: name, effect, input, boardScoped: true };
}

/**
 * The history plugin's board commands, as the core and its gateway read them.
 */
export const HISTORY_STAND_INS: CommandPlugin = Object.freeze({
  plugin: "history",
  commands: Object.freeze([
    board("vault.board.restore.plan", BOARD_RESTORE_INPUT, "read"),
    board("vault.board.restore", BOARD_RESTORE_INPUT, "write"),
    board("vault.board.writer.undo.plan", WRITER_UNDO_INPUT, "read"),
    board("vault.board.writer.undo", WRITER_UNDO_INPUT, "write"),
    {
      ...board("vault.board.changed.list", CHANGED_LIST_INPUT, "read"),
      output: CHANGED_LIST_ANSWER,
    },
  ]),
});

/**
 * A registry of every shared command and the stand-ins, every plugin on.
 */
export function historyRegistry(): CommandRegistry {
  return createRegistry([HISTORY_STAND_INS]);
}
