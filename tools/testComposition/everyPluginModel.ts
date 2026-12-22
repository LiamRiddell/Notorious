/**
 * @module
 * `#every-plugin-model` (#1717, ADR-0406 §4): every plugin package's model entry joined into a test
 * process, as each process the app composes joins them (`apps/desktop/plugins/modelJoin.ts`). A
 * plugin's data version, release, block kinds, content types and commands are its package's, so a
 * test that asks which plugin owns a kind or a command, or turns a plugin off and expects its
 * commands and kinds to go, imports this first, only from a `tests/` folder.
 */
import { MODEL_REFUSALS } from "../../apps/desktop/plugins/modelJoin.ts";

/**
 * What the join refused: nothing, for the app's own list.
 */
export const EVERY_PLUGIN_MODEL_REFUSALS = MODEL_REFUSALS;
