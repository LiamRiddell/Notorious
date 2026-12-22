/**
 * @module
 * The line's editing view as the connectors plugin hands it to the page (ADR-0397): the selected
 * lines' toolbar sections (`lineToolbar.ts`), their right-click rows (`lineMenu.ts`), the call
 * that joins blocks brought close (`proximityConnect.ts`), the label typed where it sits
 * (`labelEdit.ts`) and the picker a line dropped on the empty board opens (`lineDrop.ts`). The
 * page reads it only while the plugin is on; the line's drawing, routing and the canvas's
 * gestures stay the core's (ADR-0393).
 */
import type { LinesPart } from "@notorious/app/plugin";
import { LabelEditController } from "./labelEdit.ts";
import { LineDropPicker } from "./lineDrop.ts";
import { connectorRows } from "./lineMenu.ts";
import { CONNECTOR_SECTIONS } from "./lineToolbar.ts";
import { proximityCalls } from "./proximityConnect.ts";

/**
 * The connectors plugin's line part.
 */
export const LINES_VIEW: LinesPart = Object.freeze<LinesPart>({
  toolbar: CONNECTOR_SECTIONS,
  // The most its bar is wide (#1794): Miro's connector bar is 578 (docs/research/miro/lines-and-pen.md);
  // 10% more is 635.
  toolbarWidth: 635,
  menu: connectorRows,
  nearCalls: proximityCalls,
  labelEdits: (host) => new LabelEditController(host),
  lineDrops: (host) => new LineDropPicker(host),
});
