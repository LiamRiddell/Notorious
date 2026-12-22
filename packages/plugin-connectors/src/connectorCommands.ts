/**
 * @module
 * Every command of the connectors plugin (#1544, ADR-0393), as it hands them to the command
 * registry of every process: its board edits (`connectorEdits.ts`), its mind map edits
 * (`mindMapEdits.ts`), its reads (`connectorViews.ts`, `relationshipReads.ts`) and its view
 * commands (`connectorViews.ts`). They are data only, read by the core, the board worker and the page alike,
 * and in the registry the MCP gateway reads while the plugin is on.
 */
import type { Command, CommandPlugin } from "@notorious/commands";
import { CONNECTOR_EDIT_TABLE, type ConnectorEditName } from "./connectorEdits.ts";
import { CONNECTORS_REFUSAL } from "./heldFeatures.ts";
import { MIND_MAP_EDIT_TABLE, type MindMapEditName } from "./mindMapEdits.ts";
import { RELATIONSHIP_READ_TABLE, type RelationshipReadName } from "./relationshipReads.ts";
import {
  CONNECTOR_REQUEST_TABLE,
  CONNECTOR_VIEW_TABLE,
  type ConnectorViewName,
} from "./connectorViews.ts";

/**
 * The connectors plugin's commands: its edits, its reads, then its view commands.
 */
export const CONNECTOR_COMMAND_LIST: readonly Command[] = Object.freeze([
  ...CONNECTOR_EDIT_TABLE,
  ...MIND_MAP_EDIT_TABLE,
  ...CONNECTOR_REQUEST_TABLE,
  ...RELATIONSHIP_READ_TABLE,
  ...CONNECTOR_VIEW_TABLE,
]);

/**
 * The name of one of the connectors plugin's commands: a literal union, which the page's
 * `ConnectorCommand` is proved equal to.
 */
export type ConnectorCommandName =
  | ConnectorEditName
  | MindMapEditName
  | ConnectorViewName
  | RelationshipReadName;

/**
 * The connectors plugin's commands, as the core's registry, the board worker and the page take
 * them.
 */
export const CONNECTORS_COMMANDS: CommandPlugin = Object.freeze({
  plugin: "connectors",
  commands: CONNECTOR_COMMAND_LIST,
  // A flow animation and Delete and reconnect are held back for the alpha (ADR-0421).
  refuses: CONNECTORS_REFUSAL,
});
