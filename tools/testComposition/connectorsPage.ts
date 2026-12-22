/**
 * @module
 * The connectors plugin composed into a test process of the app (#1544, ADR-0397): its commands,
 * handlers and the line's editing view (its toolbar and menu rows, the label editor, the dropped
 * line's picker and joining blocks brought close), joined once by `composePage` as the app's
 * composition joins them, so an app test that selects a line, opens its menu or drops one sees
 * what the app shows. Tests import it first as `#connectors-page`, only from a `tests/` folder. It
 * sits in this folder, whose `deno.json` takes the app's compiler options, since it reaches the
 * page's code. The plugin's line parts are handed on for the app's tests that read them.
 */
import "./pluginWords.ts";
import { composePage } from "@notorious/app/page";
import { CONNECTORS_PAGE } from "@notorious/plugin-connectors";

composePage([CONNECTORS_PAGE]);

export {
  capDrawing,
  capIcon,
  registerCapIcons,
} from "../../packages/plugin-connectors/src/capIcons.ts";
export { lineTextRows } from "../../packages/plugin-connectors/src/lineTextRows.ts";
export {
  LINE_STYLE_POPOVER,
  lineStyleView,
  stylePatch,
} from "../../packages/plugin-connectors/src/lineStylePopover.tsx";
export {
  LINE_TEXT_POPOVER,
  textMenuItem,
} from "../../packages/plugin-connectors/src/lineTextPopover.tsx";
export {
  CONNECTOR_SECTION_IDS,
  CONNECTOR_SECTIONS,
  LABEL_SIZE_PRESETS,
  labelLook,
  labelLookInputs,
  labelOrientation,
  orientationInputs,
} from "../../packages/plugin-connectors/src/lineToolbar.ts";
export {
  connectorRows,
  endsFloat,
  oneLineToLabel,
} from "../../packages/plugin-connectors/src/lineMenu.ts";
export {
  allDropKinds,
  dropEntries,
  dropKinds,
  droppedBlockCalls,
  facingSide,
  freeLineCalls,
  LineDropPicker,
  START_GONE,
} from "../../packages/plugin-connectors/src/lineDrop.ts";
export {
  MOST_NEAR_BLOCKS,
  proximityCalls,
} from "../../packages/plugin-connectors/src/proximityConnect.ts";
export {
  cutLabel,
  labelCut,
  LabelEditController,
  labelGone,
  labelWords,
  lineGone,
} from "../../packages/plugin-connectors/src/labelEdit.ts";
export { LINES_VIEW } from "../../packages/plugin-connectors/src/linesView.ts";
