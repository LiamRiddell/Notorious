/**
 * @module
 * What a card may do from its own controls (a board link's Open arrow, Restore, Change board and
 * Delete, ADR-0072): run a registered command, as every user action does, through the board
 * screen's command runner. The board screen and the Storybook harness provide it around the card
 * layer; a card drawn with neither runs nothing. It also says which card is being named on the
 * card itself (a new sub board's name, ready to type), which changes only when naming starts or
 * ends, so no card draws again while the board pans.
 */
import { createContext } from "react";
import type { CommandName } from "./contract.ts";

/**
 * The core commands a card's control may run: getting the update and restoring a document from the
 * trash.
 */
export type CardAppCommand = "app.update.install" | "vault.asset.restore";

/**
 * What a card may do.
 */
export interface CardActions {
  /**
   * Runs a registered command with its input; a refusal is said by the board, never thrown.
   */
  run(command: CommandName, input: unknown): void;
  /**
   * Runs a command of the core's own, as the person's, for a card's control that is no edit of the
   * board: getting the update and restoring a trashed document (a placeholder's actions). A refusal
   * is said as the notice, never thrown. Left out where a card runs nothing.
   */
  runApp?(command: CardAppCommand, input: unknown): void;
  /**
   * Selects the block `id` alone and gives the board the keyboard, as a press on the block's words
   * does, for a control that is refused with a key that works on the selection (a box on a locked
   * block, #3999). Left out where a card has no board around it.
   */
  selectAlone?(id: string): void;
  /**
   * The block whose name is being typed on its card, or null.
   */
  readonly naming: string | null;
}

/**
 * A card drawn outside a board runs nothing and names nothing.
 */
export const NO_CARD_ACTIONS: CardActions = Object.freeze({ run: () => {}, naming: null });

/**
 * Where a card reads what it may do.
 */
export const CardActionsContext = createContext<CardActions>(NO_CARD_ACTIONS);
