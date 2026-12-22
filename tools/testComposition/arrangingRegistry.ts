/**
 * @module
 * The arranging plugin's commands in a test of the Code Mode isolate (#1773): a registry of every
 * shared command and the arranging plugin's (`board.block.layout`, `board.block.tidy`, align and
 * distribute), as the app's board worker plans them, for a test whose subject is a script's call
 * to one of them through the bindings. Tests import it only from a `tests/` folder, as
 * `#arranging-registry`.
 */
import { createRegistry } from "@notorious/commands";
import { ARRANGING_COMMANDS } from "@notorious/plugin-arranging/commands";

/**
 * Every shared command and the arranging plugin's.
 */
export const ARRANGING_REGISTRY = createRegistry([ARRANGING_COMMANDS]);
