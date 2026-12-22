/**
 * @module
 * @notorious/plugin-connectors/commands: the connectors plugin's commands and their plans, data
 * only, for the processes that keep a command registry and draw nothing: the core, its MCP gateway
 * and the board worker, which plans their edits. The page takes them with the rest of the plugin
 * from the main entry. See README.md (ADR-0364, ADR-0393).
 */
export {
  CONNECTOR_COMMAND_LIST,
  type ConnectorCommandName,
  CONNECTORS_COMMANDS,
} from "./src/connectorCommands.ts";
export { MAX_STYLED_CONNECTORS } from "./src/connectorEdits.ts";
export { CONNECTOR_PREVIEW_STYLE_INPUT, LINE_LABEL_INPUT } from "./src/connectorViews.ts";
export { FLOW_READ_INPUT, flowAnswer } from "./src/flowPlans.ts";
export { planMapChild, planMapSibling } from "./src/mindMapTyping.ts";
export {
  MAP_READ_INPUT,
  mapReadAnswer,
  type MapReadReply,
  MAX_OUTLINE_DEPTH,
  MAX_OUTLINE_NODES,
  MAX_OUTLINE_TEXT,
  MAX_OUTLINE_WORDS,
  type OutlineItem,
  parseOutline,
  planMapAdd,
} from "./src/mindMapOutline.ts";
export { planMapPromote, planMapReorder } from "./src/mindMapKeys.ts";
export { planMapColor, planMapLayout, planMapReparent } from "./src/mindMapMoves.ts";
export {
  branchLine,
  branchShape,
  MAP_BRANCH_COLORS,
  type MapLayout,
  mapNodesOf,
  mapRootOf,
} from "./src/mindMapBranches.ts";
export { floats, type FloatSource, pinnedEnd, planFloat } from "./src/floatPlans.ts";
export {
  type InsertBlockInput,
  lineMiddle,
  planInsertBlock,
  splitLabels,
} from "./src/insertPlan.ts";
export {
  boardMultiConnectSource,
  MAX_MULTI_CONNECTIONS,
  MAX_NAMED_REFUSALS,
  type MultiConnectInput,
  type MultiConnectSource,
  planConnectMany,
} from "./src/multiConnectPlans.ts";
export {
  boardNearSource,
  boxGap,
  type ConnectNearInput,
  DEFAULT_NEAR_DISTANCE,
  MAX_NEAR_BLOCKS,
  MAX_NEAR_DISTANCE,
  type NearBlock,
  type NearSource,
  planConnectNear,
} from "./src/proximityPlans.ts";
export { type AddConnectedInput, planAddConnected } from "./src/quickCreatePlan.ts";
