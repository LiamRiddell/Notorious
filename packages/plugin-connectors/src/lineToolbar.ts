/**
 * @module
 * The selected connector's context toolbar (#62, ADR-0100, #1901), in the reference whiteboard's
 * controls and in the one slot order every kind shares (K2, ADR-0459): slot 1, the kind's own
 * controls, the start cap, the reverse button, the end cap and the line type, then Add object at
 * the end beside Insert into the line (`board.connector.insert_block`, `place` `end` or `along`);
 * slot 3, Add text, a popover that holds Add text itself and Text direction, Text size and Text
 * color (#67, #108), every label level or turned with the line, at one size and in one color; slot
 * 4, a color dot opening the colors and the Line style popover with the width, type, pattern,
 * opacity and a Line jumps switch; slot 8, Comment, then Lock, as ADR-0461 orders them; slot 9,
 * More, the line's right-click menu with Copy style and Paste style. Every control is a registered
 * command: a cap or a popover choice runs `board.connector.style` once for every selected
 * connector, one change and one undo step, and reverse runs `board.connector.reverse`. Several
 * connectors read as one: a control shows the value they share, or `mixed`. A selection of blocks
 * and connectors offers only what both share, which today is the More menu, as a mixed selection
 * does in the reference whiteboard. The sections are the connectors plugin's (ADR-0397), offered by
 * the core's `ConnectorOffers` only while the plugin is on; how the selected lines' style is read
 * (`connectorValue`, `capName`, the line style's rows in More) stays the core's, since the shared
 * toolbar and style panel read it too. Look and Flow stay in their own section, where the cut
 * back's hold (ADR-0421) leaves them.
 *
 * ```mermaid
 * flowchart LR
 *   SELECTED["Selected connectors"] --> STATE["Shared caps, line, color: or mixed"]
 *   STATE --> BAR["Start cap | Reverse | End cap | Line type | Add object | Insert | Add text | Color | Line style | Comment | Lock | More"]
 *   BAR -->|"board.connector.style { ids, patch }"| ONE["One change, one undo"]
 *   BAR -->|"board.connector.reverse { ids }"| ONE
 *   BAR -->|"board.connector.insert_block { id, kind, place }"| ONE
 * ```
 */
import {
  CONNECTOR_CAPS,
  LINE_FLOWS,
  LINE_LOOKS,
  LINE_SHAPES,
  lineLookOf,
  NOTE,
  TEXT,
} from "@notorious/model/blocks";
import {
  capName,
  connectorValue,
  type ControlChoice,
  type ControlEnabled,
  type ControlState,
  LOCK_SECTION,
  type MessageId,
  type SceneConnector,
  SECTION_GROUP,
  SECTION_ORDER,
  selectedConnectors,
  type SelectionView,
  type StyleItem,
  type ToolbarControl,
  type ToolbarSection,
  UNLOCK_SECTION,
  worded as wordedCore,
} from "@notorious/app/plugin";
import { translate, worded } from "./connectorsWords.ts";
import { capIcon, FLOW_ICON, REVERSE_ICON, shapeIcon } from "./capIcons.ts";
import { LINE_STYLE_POPOVER } from "./lineStylePopover.tsx";
import { LINE_TEXT_POPOVER } from "./lineTextPopover.tsx";

export {
  LABEL_SIZE_PRESETS,
  labelLook,
  labelLookInputs,
  labelOrientation,
  orientationInputs,
} from "./lineLabels.ts";

/**
 * The connector toolbar's section ids.
 */
export const CONNECTOR_SECTION_IDS = Object.freeze({
  caps: "lineCaps",
  insert: "lineInsert",
  style: "lineStyle",
  text: "lineText",
  color: "lineColor",
  stroke: "lineStroke",
});

/**
 * Whether a control can run: with a connector selected.
 */
function anyConnector(selection: SelectionView): ControlEnabled {
  return selectedConnectors(selection).length > 0
    ? true
    : { reason: translate("line.selectALine") };
}

/**
 * The input that sets `patch` on every selected connector as one change, or none with none
 * selected.
 */
function styleInputs(
  selection: SelectionView,
  patch: Readonly<Record<string, string | number>>,
): readonly unknown[] {
  const ids = selectedConnectors(selection).map((connector) => connector.id);
  return ids.length === 0 ? [] : [{ ids, patch }];
}

/**
 * A cap picker for one end: a menu of caps, each setting that end's cap on every selected
 * connector.
 */
function capControl(field: "startCap" | "endCap"): ToolbarControl {
  const start = field === "startCap";
  const end = start ? "start" : "end";
  // Each cap drawn as it is drawn on the board, at this end (capIcons.ts).
  const choices = CONNECTOR_CAPS.map((cap): ControlChoice =>
    Object.freeze({
      id: cap,
      // The name is made when read, in the language shown then.
      get label(): string {
        return capName(cap);
      },
      icon: capIcon(cap, end),
      command: "board.connector.style",
      inputs: (selection: SelectionView) => styleInputs(selection, { [field]: cap }),
    })
  );
  return worded<ToolbarControl>(start ? "line.startOfLine" : "line.endOfLine", {
    id: end,
    kind: "menu",
    icon: capIcon(start ? "none" : "stealth", end),
    action: { choices, shows: "grid" },
    state: (selection): ControlState => connectorValue(selectedConnectors(selection), field),
    enabled: anyConnector,
  });
}

/**
 * The line type picker (#57, #85): the types of `LINE_SHAPES`, setting `shape` on every selected
 * connector, its button showing the type they share.
 */
const LINE_SHAPE: ToolbarControl = worded<ToolbarControl>("line.lineType", {
  id: "shape",
  kind: "menu",
  icon: shapeIcon("elbowed"),
  action: {
    choices: LINE_SHAPES.map((shape): ControlChoice =>
      // The words a screen reader says are one message over the line type (`line.word`).
      worded<ControlChoice>("line.word", {
        id: shape,
        icon: shapeIcon(shape),
        command: "board.connector.style",
        inputs: (selection) => styleInputs(selection, { shape }),
      }, { word: shape })
    ),
    shows: "chosen",
  },
  state: (selection): ControlState => connectorValue(selectedConnectors(selection), "shape"),
  enabled: anyConnector,
});

/**
 * Reverse: every selected connector runs the other way, its caps where they were.
 */
const REVERSE: ToolbarControl = worded<ToolbarControl>("line.reverseDirection", {
  id: "reverse",
  kind: "button",
  icon: REVERSE_ICON,
  action: {
    command: "board.connector.reverse",
    inputs: (selection) => {
      const ids = selectedConnectors(selection).map((connector) => connector.id);
      return ids.length === 0 ? [] : [{ ids }];
    },
  },
  state: () => undefined,
  enabled: anyConnector,
});

/**
 * Add text (#67, #108, #1901): a popover holding Add text, a new label on the one selected line
 * opened for typing where it sits, as +T does in the reference whiteboard, then Text direction,
 * Text size and Text color, which wait for a label.
 */
const ADD_TEXT: ToolbarControl = worded<ToolbarControl>("line.addText", {
  id: "text",
  kind: "popover",
  icon: "type",
  action: { popover: LINE_TEXT_POPOVER },
  state: () => undefined,
  enabled: anyConnector,
});

/**
 * The color dot's item (#1901): the line's color, a filled dot opening the board's colors and
 * the person's brand colors, standing for the line's `color` (`connectorField`). Any board color,
 * `#rrggbb` included, and no "No color": a line with none would be lost. The width, type,
 * pattern and opacity are the Line style popover's.
 */
export const LINE_COLOR_ITEM: StyleItem = Object.freeze({
  panel: "color",
  color: "border",
  opacity: null,
  fields: Object.freeze(["border"] as const),
  palette: "board",
  allowNone: false,
  allowCustom: true,
  autoSize: false,
  swatch: true,
  on: "connectors",
});

/**
 * The color dot (#1901): the color the lines share, or two halves for lines that differ.
 */
const LINE_COLOR: ToolbarControl = wordedCore<ToolbarControl>("bar.color", {
  id: "color",
  kind: "popover",
  icon: "palette",
  action: { style: LINE_COLOR_ITEM },
  state: (selection) => connectorValue(selectedConnectors(selection), "color"),
  enabled: anyConnector,
});

/**
 * Line style (#1901): the reference whiteboard's popover of the line's width from 1 to 24, type,
 * pattern, opacity and a Line jumps switch.
 */
const LINE_STYLE: ToolbarControl = worded<ToolbarControl>("line.lineStyle", {
  id: "line",
  kind: "popover",
  icon: "pen-line",
  action: { popover: LINE_STYLE_POPOVER },
  state: () => undefined,
  enabled: anyConnector,
});

/**
 * The kinds Add object at the end and Insert into the line offer (#45), as their add tools show
 * them: a sticky, a note, a shape and a text block.
 */
const INSERTED_KINDS: readonly { kind: string; name: MessageId; icon: string }[] = Object.freeze([
  { kind: "sticky", name: "bar.kind.stickyNote", icon: "sticky-note" },
  { kind: NOTE.kind, name: "bar.kind.note", icon: "notepad-text" },
  // The shape is the shapes plugin's kind (#1544), named by its kind, as the core names it.
  { kind: "shape", name: "bar.kind.shape", icon: "square" },
  { kind: TEXT.kind, name: "bar.kind.text", icon: "type" },
]);

/**
 * Whether a block can be put into a line: on one line alone, which it splits or extends.
 */
function oneConnector(selection: SelectionView): ControlEnabled {
  const one = selectedConnectors(selection).length === 1 && selection.blocks.length === 0;
  return one ? true : { reason: translate("line.selectOneLine") };
}

/**
 * A menu of kinds, each one `board.connector.insert_block` that puts a block of its kind into the
 * one selected line at `place` as one change: past its end (Add object at the end, the reference
 * whiteboard's) or into its middle, splitting it in two (Insert into the line, #45).
 */
function insertControl(
  place: "end" | "along",
  words: "line.addObjectAtEnd" | "line.insertIntoLine",
  icon: string,
): ToolbarControl {
  // The same menu of kinds for both places; only the input's `place` differs.
  return worded<ToolbarControl>(words, {
    id: place,
    kind: "menu",
    icon,
    action: {
      choices: INSERTED_KINDS.map((entry): ControlChoice =>
        wordedCore<ControlChoice>(entry.name, {
          id: entry.kind,
          icon: entry.icon,
          command: "board.connector.insert_block",
          inputs: (selection) => {
            const [line] = selectedConnectors(selection);
            return line === undefined || oneConnector(selection) !== true
              ? []
              : [{ id: line.id, kind: entry.kind, place }];
          },
          enabled: oneConnector,
        })
      ),
      shows: "icon",
    },
    state: () => undefined,
    enabled: oneConnector,
  });
}

/**
 * Add object at the end (#1901): a block of the chosen kind past the line's end, the line reaching
 * it, as the reference whiteboard's Add object at the end does.
 */
const ADD_AT_END: ToolbarControl = insertControl("end", "line.addObjectAtEnd", "circle-plus");

/**
 * Insert into the line (#45): a block of the chosen kind in the middle of the line, splitting it
 * in two. Held back for the alpha (ADR-0421, ADR-0459) by its control id.
 */
const INSERT_ALONG: ToolbarControl = insertControl("along", "line.insertIntoLine", "plus");

/**
 * The look every selected connector matches (#516), `mixed` when they differ or one matches no
 * look, or undefined with none selected.
 */
export function connectorLook(connectors: readonly SceneConnector[]): string | undefined {
  let found: string | undefined;
  for (const connector of connectors) {
    const look = lineLookOf(connector.style)?.id ?? "mixed";
    if (found === undefined) found = look;
    else if (found !== look) return "mixed";
  }
  return found;
}

/**
 * The look picker (#516, ADR-0210): every registered line look by name, each one
 * `board.connector.look` for every selected connector, the look they share checked.
 */
const LINE_LOOK: ToolbarControl = worded<ToolbarControl>("line.lineLook", {
  id: "look",
  kind: "menu",
  icon: "spline",
  action: {
    choices: LINE_LOOKS.map((look): ControlChoice => ({
      id: look.id,
      label: look.name,
      command: "board.connector.look",
      inputs: (selection) => {
        const ids = selectedConnectors(selection).map((connector) => connector.id);
        return ids.length === 0 ? [] : [{ ids, look: look.id }];
      },
    })),
    shows: "choice",
  },
  state: (selection): ControlState => connectorLook(selectedConnectors(selection)),
  enabled: anyConnector,
});

/**
 * The flow picker (#514, ADR-0199): still, or a light running along the line towards its end or
 * its start, setting `flow` on every selected connector.
 */
const LINE_FLOW: ToolbarControl = worded<ToolbarControl>("line.lineAnimation", {
  id: "flow",
  kind: "menu",
  icon: FLOW_ICON,
  action: {
    choices: LINE_FLOWS.map((flow): ControlChoice =>
      worded<ControlChoice>("line.word", {
        id: flow,
        command: "board.connector.style",
        inputs: (selection) => styleInputs(selection, { flow }),
      }, { word: flow })
    ),
    shows: "icon",
  },
  state: (selection): ControlState => connectorValue(selectedConnectors(selection), "flow"),
  enabled: anyConnector,
});

/**
 * The sections a selection of connectors offers, in the K2 slot order (ADR-0459). Priority is how
 * long a section stays on a narrow bar: the lowest folds into More first, Look and Flow, then
 * Insert into the line and Add object at the end.
 */
export const CONNECTOR_SECTIONS: readonly ToolbarSection[] = Object.freeze([
  {
    id: CONNECTOR_SECTION_IDS.caps,
    order: SECTION_ORDER.lineCaps,
    priority: 90,
    group: SECTION_GROUP.line,
    mode: "block",
    controls: [capControl("startCap"), REVERSE, capControl("endCap"), LINE_SHAPE],
  },
  {
    id: CONNECTOR_SECTION_IDS.insert,
    order: SECTION_ORDER.lineInsert,
    priority: 40,
    group: SECTION_GROUP.line,
    mode: "block",
    controls: [ADD_AT_END, INSERT_ALONG],
  },
  {
    id: CONNECTOR_SECTION_IDS.style,
    order: SECTION_ORDER.lineStyle,
    priority: 10,
    group: SECTION_GROUP.line,
    mode: "block",
    controls: [LINE_LOOK, LINE_FLOW],
  },
  {
    id: CONNECTOR_SECTION_IDS.text,
    order: SECTION_ORDER.lineText,
    priority: 60,
    group: SECTION_GROUP.text,
    mode: "block",
    controls: [ADD_TEXT],
  },
  {
    id: CONNECTOR_SECTION_IDS.color,
    order: SECTION_ORDER.lineColor,
    priority: 80,
    group: SECTION_GROUP.appearance,
    mode: "block",
    controls: [LINE_COLOR],
  },
  {
    id: CONNECTOR_SECTION_IDS.stroke,
    order: SECTION_ORDER.lineStroke,
    priority: 70,
    group: SECTION_GROUP.appearance,
    mode: "block",
    controls: [LINE_STYLE],
  },
  // A line locks in place as a block does (#1099): Lock, or Unlock alone when every line is.
  LOCK_SECTION,
  UNLOCK_SECTION,
]);
