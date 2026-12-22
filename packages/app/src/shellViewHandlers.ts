/**
 * @module
 * The view commands of the window's own parts that `pageCommands.ts` holds with every other view
 * command's handler: the tool rail's (`railViewHandlers.ts`) and the skip links' and regions'
 * (`regionViewHandlers.ts`). One import for the table, so the page's command table stays within
 * the size its file is listed at.
 */
import { RAIL_VIEW_HANDLERS } from "./railViewHandlers.ts";
import { REGION_VIEW_HANDLERS } from "./regionViewHandlers.ts";

/**
 * The rail's and the regions' handlers, by command name.
 */
export const SHELL_VIEW_HANDLERS = { ...RAIL_VIEW_HANDLERS, ...REGION_VIEW_HANDLERS } as const;
