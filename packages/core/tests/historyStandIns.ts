/**
 * @module
 * Stand-ins for the history plugin's five board commands (`vault.board.restore`, its plan,
 * `vault.board.writer.undo`, its plan and `vault.board.changed.list`) and its three app commands on
 * the mark of where the person last looked, which its package declares and the app composes
 * (`@notorious/plugin-history`, ADR-0378). No package under `packages/` imports a plugin package,
 * so the core's tests and the gateway's hand their registry these, made from the inputs the core
 * owns; the core's answer to each is the core's, and the plugin's own commands are tested in its
 * package and through the app's composition.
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
 * One app command on the mark of where the person last looked, which no agent is offered.
 */
function look(name: string, input: AppCommand["input"]): AppCommand {
  return { kind: "app", name, title: name, description: name, effect: "write", input };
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
    look("app.history.look", LOOK_INPUT),
    look("app.history.look.clear", LOOK_CLEAR_INPUT),
    look("app.history.look.restore", LOOK_RESTORE_INPUT),
  ]),
});
