/**
 * @module
 * Everything the connectors plugin hands the page (ADR-0364, ADR-0393, ADR-0397): its commands,
 * the handlers of its view commands and the line's editing view (`lines`: its toolbar and menu
 * rows, the label editor, the dropped line's picker and joining blocks brought close). The
 * connector is no block kind, so the plugin hands no `blockKinds` and no model part: a stored line,
 * its route and its drawing are the core's, drawn whatever the switch. The registry refuses each
 * of the plugin's commands by name while it is off, the page reads `lines` only while it is on,
 * and the shared rows and gestures that run its commands (Connect in the selection menu, the
 * line tool, a dragged end) name them by `ConnectorCommand`.
 */
import type { PagePlugin } from "@notorious/app/plugin";
import { CONNECTORS_COMMANDS } from "./connectorCommands.ts";
import { CONNECTOR_HANDLERS } from "./connectorHandlers.ts";
import { LINES_VIEW } from "./linesView.ts";
import { CONNECTORS_WORDS_PART } from "./connectorsWords.ts";

/**
 * The connectors plugin's page parts.
 */
export const CONNECTORS_PAGE: PagePlugin = Object.freeze({
  plugin: "connectors",
  commands: CONNECTORS_COMMANDS,
  handlers: CONNECTOR_HANDLERS,
  lines: LINES_VIEW,
  words: CONNECTORS_WORDS_PART,
});
