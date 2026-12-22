/**
 * @module
 * The connectors plugin's commands in a test of the collaboration server (#1544, ADR-0393): a
 * registry of every shared command and the connectors plugin's, as the app's board worker plans
 * them, for a server test whose subject is the core's and that makes a connected copy on its way
 * (a link card's or a drawing's), and for a page test whose rows or gestures make the plugin's
 * calls (the line's toolbar, a bend), and for an agent's test through the gateway and a server
 * (`connectionAgents`, `multiConnectAgents`). Tests import it only from a `tests/` folder, as
 * `#connectors-registry`, and hand `CONNECTORS_REGISTRY` to `CollaborationServer`. A test whose
 * subject is one of the plugin's commands lives with the app's composition (`apps/desktop/tests/`).
 */
import { createRegistry } from "@notorious/commands";
import { CONNECTORS_COMMANDS } from "@notorious/plugin-connectors/commands";

/**
 * Every shared command and the connectors plugin's.
 */
export const CONNECTORS_REGISTRY = createRegistry([CONNECTORS_COMMANDS]);
