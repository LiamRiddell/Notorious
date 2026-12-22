/**
 * @module
 * Presses and clicks of the scene's input (`sceneInput.ts`): what a left press takes (a badge, a
 * tool's own gesture, a line's end or bend handle, a handle, a connection dot, a block, a frame or
 * the board), the drag a press turns into once it travels, and the selection a still click makes,
 * groups and links included (#189, #992, #1253).
 */
import type { Point } from "./camera.ts";
import { isAddTool } from "./addTools.ts";
import { linkClickAction } from "./linkClick.ts";
import type { Tool } from "./inputTools.ts";
import { DOT_THRESHOLD } from "./inputPointer.ts";
import {
  boardPoint,
  boardReadOnly,
  clickEdits,
  dragThreshold,
  type InputContext,
  NONE_LEFT_OUT,
  selectableAt,
  selectionHandle,
} from "./inputContext.ts";
import { type Gesture, NOT_DRAGGED, type PressGesture, type PressTarget } from "./inputGestures.ts";
import { pageTimer } from "./longPress.ts";
import { startAdd } from "./addToolInput.ts";
import { pressBend, startConnect, startLine } from "./connectorInput.ts";
import { labelPress, startLabelDrag } from "./connectorLabelInput.ts";
import { startErase } from "./inkInput.ts";
import { startMarquee } from "./marqueeInput.ts";
import { startMove } from "./moveInput.ts";
import { startResize } from "./resizeInput.ts";
import { pressRotate } from "./rotateInput.ts";
import { startPan } from "./viewInput.ts";
import { AGENT_CHIP_COMMAND } from "./agentChips.ts";
/**
 * A left press on one of the badges drawn over the board, whatever the tool: a link badge
 * follows its link (#226), a reaction pill adds the viewer's reaction or takes it back (#232), a
 * folded block's count unfolds it (#550), a note's header chevron collapses or expands it
 * (#777) and an embed's play glyph plays it (#182). True when the press was on one and was handled.
 */
export function pressedBadge(context: InputContext, screen: Point): boolean {
  const host = context.host;
  // A block header's buttons are drawn over everything on the board (design specification §3.4).
  const action = host.headerActionAt?.(screen);
  if (action !== undefined) {
    const command = action.action.command;
    if (command !== null) host.runHeaderCommand?.(command.name, command.input);
    else if (action.action.id === "fold") host.toggleCollapsed?.(action.id, action.collapsed);
    else host.contextMenu(screen, action.id);
    return true;
  }
  // An agent's name chip is drawn over the blocks it holds: a press on it opens the agent's thread.
  if (host.agentChipAt?.(screen) !== undefined) {
    host.runHeaderCommand?.(AGENT_CHIP_COMMAND.name, AGENT_CHIP_COMMAND.input);
    return true;
  }
  const linked = host.linkAt?.(screen);
  if (linked !== undefined) {
    host.followLink?.(linked);
    return true;
  }
  const pill = host.reactionAt?.(screen);
  if (pill !== undefined) {
    host.react?.(pill);
    return true;
  }
  const folded = host.foldAt?.(screen);
  if (folded !== undefined) {
    host.unfold?.(folded);
    return true;
  }
  // The glyph of an embed is a card's own, so it comes after the badges drawn over cards.
  const played = host.playAt?.(screen);
  if (played !== undefined) {
    host.play?.(played);
    return true;
  }
  const toggled = host.collapseToggleAt?.(screen);
  if (toggled === undefined) return false;
  host.toggleCollapsed?.(toggled.id, toggled.collapsed);
  return true;
}

/**
 * A press of the main button with `tool`: adding a block, starting a connector, dragging a
 * selected connector's end, resizing the selection by a handle, or a press that a release or a
 * drag turns into a click, a move or a marquee.
 */
export function pressLeft(context: InputContext, screen: Point, tool: Tool): void {
  const host = context.host;
  const point = boardPoint(context, screen);
  if (pressTool(context, tool, screen, point)) return;
  const readOnly = boardReadOnly(context);
  // A selected connector's end handle wins over the block under it (#48).
  const end = tool === "select" && !readOnly ? host.endHandleAt(point) : undefined;
  if (end !== undefined) {
    context.set({ kind: "reconnect", ...end, start: screen, moved: false, ...NOT_DRAGGED });
    return;
  }
  // A label is drawn over the lines, their bend handles and the cards, so it is taken before
  // them (#108); the bend handle it covers is reached once the label is slid aside.
  const label = tool === "select" ? host.labelAt?.(point) : undefined;
  // A bend handle of a selected connector is grabbed the same way (#102).
  const bend = tool === "select" && !readOnly && label === undefined
    ? host.bendHandleAt?.(point)
    : undefined;
  if (bend !== undefined) {
    pressBend(context, bend, screen);
    return;
  }
  const handle = selectionHandle(context, point);
  if (handle !== undefined && startResize(context, handle, point)) return;
  if (tool === "select" && pressRotate(context, point)) return;
  // A connection dot wins over the block under it, and loses to a resize handle (#113).
  const dot = tool === "select" && !readOnly ? host.dotAt(point) : undefined;
  if (dot !== undefined) {
    startConnect(context, dot.block, dot.side, screen, DOT_THRESHOLD, false, dot.side);
    return;
  }
  const pressed = label === undefined ? pressTarget(context, point) : labelPress(label);
  const selection = host.selection();
  const press: PressGesture = {
    kind: "press",
    start: screen,
    button: 0,
    anchor: point,
    ...pressed,
    selectedAtPress: pressed.id !== undefined && selection.length === 1 &&
      selection[0] === pressed.id,
  };
  context.set(press);
  // Held still on the empty board or an unselected block, the press turns into a precise
  // marquee (#162); a selected block's drag still moves the selection.
  const onSelected = pressed.id !== undefined && host.selected(pressed.id);
  const marquee = pressed.connector === undefined && !onSelected;
  // A finger has no right button: held still anywhere, its release opens the menu (#233).
  if (tool === "select" && (marquee || context.state.pointerKind === "touch")) {
    startLongPress(context, press, marquee);
  }
}

/**
 * The tools that act at once: adding a block (the pen's line too), starting a connector,
 * erasing, or drawing a lasso's loop; true when `tool` is one of them. A read-only board
 * refuses all but the lasso, saying why (#237).
 */
export function pressTool(context: InputContext, tool: Tool, screen: Point, point: Point): boolean {
  // Selecting changes no board, so the lasso works on a read-only board too.
  if (tool === "lasso") {
    context.set({ kind: "lasso", points: [point] });
    return true;
  }
  // A click with the comment tool pins a comment and changes nothing else: no block is
  // selected, moved or edited while it is in use (#208).
  if (tool === "comment") {
    const pressed = pressTarget(context, point);
    context.host.comment?.(point, {
      block: pressed.id ?? pressed.frame,
      connector: pressed.connector,
    });
    return true;
  }
  const adds = isAddTool(tool);
  if (!adds && tool !== "connect" && tool !== "erase") return false;
  if (boardReadOnly(context)) context.host.refusedWrite?.();
  else if (isAddTool(tool)) startAdd(context, tool, screen, point);
  else if (tool === "connect") startLine(context, point, screen);
  else startErase(context, point);
  return true;
}

/**
 * What a left press at a board point holds (#174): a card, or a frame by its name or border;
 * a selected frame's inside, which drags the frame (a design tool's rule); or the empty inside of
 * an unselected frame, empty or not, which is board, as in the reference whiteboard: a click clears
 * the selection and a drag draws a marquee. A frame is taken by its name, its border, a marquee or
 * Tab, so none is ever out of reach (rule S1, parity_13).
 */
export function pressTarget(context: InputContext, point: Point): PressTarget {
  const host = context.host;
  const id = selectableAt(context, point);
  const none = { id: undefined, frame: undefined, inside: false, connector: undefined };
  if (id !== undefined) return { ...none, id };
  // A connector over the empty board or a frame's inside is taken before the frame (#44).
  const connector = host.connectorAt(point);
  if (connector !== undefined) return { ...none, connector };
  const frame = host.frameAt(point, NONE_LEFT_OUT);
  if (frame === undefined) return none;
  const holds = host.holdsBlocks(frame);
  if (host.selected(frame)) return { ...none, id: frame, inside: holds };
  return none;
}

/**
 * A press that travels far enough becomes a drag: a right drag pans, a drag on a card moves
 * the selection, and a drag on the empty board draws a marquee. A drag on a block someone else
 * holds moves the free rest of the selection, or nothing at all, and keeps the selection
 * (#471). A finger's drag on the empty board pans, as in the reference whiteboard: its marquee
 * needs a long press first (#233).
 */
export function maybeStartDrag(context: InputContext, gesture: PressGesture, screen: Point): void {
  const distance = Math.abs(screen.x - gesture.start.x) + Math.abs(screen.y - gesture.start.y);
  if (distance < dragThreshold(context)) return;
  const touch = context.state.pointerKind === "touch" && !context.longPress.heldStill(gesture);
  // A finger's drag on a line pans; on a label it slides the label, as a mouse's does.
  const pans = touch && gesture.connector !== undefined && gesture.label === undefined;
  if (gesture.button === 2 || pans) {
    // A right drag pans, and the menu its release would open is not wanted.
    context.state.suppressMenu = true;
    startPan(context, gesture.start);
    context.move(screen, context.state.modifiers);
    return;
  }
  // A drag from a label slides it along its line (#108); one from the line moves nothing, as
  // its ends belong to their blocks (#44).
  if (gesture.label !== undefined) return startLabelDrag(context, gesture.label, screen);
  if (gesture.connector !== undefined) return;
  // A press held still first draws a precise marquee, on a block as on the board (#162). A card
  // locked in place, or one removed since the press, is board to the drag: a marquee starts
  // there (ADR-0078), or for a finger a pan. A card someone else holds is not board: the drag
  // is refused, so it never clears a selection the person made on purpose (#471).
  if (context.longPress.longPressed(gesture)) {
    startMarquee(context, gesture, true);
  } else if (gesture.id !== undefined && boardReadOnly(context)) {
    // Nothing on a read-only board moves: the drag is refused, saying why, and the selection
    // stays (#237).
    context.set({ kind: "refused" });
    context.setCursor("not-allowed");
    context.host.refusedWrite?.();
    return;
  } else if (gesture.id !== undefined && context.host.lockedBy(gesture.id) !== undefined) {
    if (!startMove(context, gesture.id, gesture.anchor)) {
      context.set({ kind: "refused" });
      context.setCursor("not-allowed");
      return;
    }
  } else if (gesture.id === undefined || !startMove(context, gesture.id, gesture.anchor)) {
    if (touch) startPan(context, gesture.start);
    else startMarquee(context, gesture);
  }
  context.move(screen, context.state.modifiers);
}

/**
 * A click without a drag: on a block, select only it (Shift or Ctrl adds or removes it); on
 * the only selected block, when its kind edits on a click, edit it where it was clicked; on
 * the empty board, or the empty inside of a selected frame, clear the selection. Ctrl on a
 * block inside a group picks that block rather than its group (#992, ADR-0239).
 */
export function click(context: InputContext, gesture: PressGesture): void {
  const host = context.host;
  const additive = context.state.modifiers.shift || context.state.modifiers.command;
  if (gesture.connector !== undefined) return clickConnector(context, gesture.connector, additive);
  // A click on a block that links somewhere follows the link where the board is only viewed
  // (#1253); while it is edited Ctrl adds the block, as Shift does (ADR-0417 M3).
  const linked = gesture.inside ? undefined : followedOnClick(context, gesture);
  if (linked !== undefined) return host.followLink?.(linked);
  if (clickMember(context, gesture)) return;
  // A click that is not on a connector, without Shift or Ctrl, lets go of the connectors.
  if (!additive && host.connectorSelection().length > 0) host.selectConnectors([]);
  const id = gesture.inside ? undefined : gesture.id ?? gesture.frame;
  if (id === undefined) {
    if (!additive) host.select([]);
    return;
  }
  // A second click on a selected group's member steps one level in, as a double click does (S2).
  if (!additive && gesture.selectedAtPress && stepsIn(context, gesture)) return;
  if (!additive && gesture.selectedAtPress && clickEdits(context, id)) {
    host.edit(id, gesture.anchor);
    return;
  }
  if (!additive) {
    host.select([id]);
    return;
  }
  const selection = host.selection();
  host.select(
    selection.includes(id) ? selection.filter((other) => other !== id) : [...selection, id],
  );
}

/**
 * A click on a member of the selected group (ADR-0417 S2): the member, or the inner group holding
 * it, is selected and the group entered, as a double click does (#189). False for a click that is
 * not on a member of what is selected.
 */
export function stepsIn(context: InputContext, gesture: PressGesture): boolean {
  const host = context.host;
  const group = gesture.id;
  if (group === undefined || gesture.inside || host.selectable === undefined) return false;
  const member = host.target(gesture.anchor);
  if (member === undefined || member === group || !host.selected(group)) return false;
  host.select([host.selectable(member, group) ?? member]);
  context.state.steppedIn = true;
  return true;
}

/**
 * The block a still click follows the link of (#1253), or undefined when it is the ordinary
 * press. Ctrl on a block inside a group the selection has not entered looks at that block
 * first, as the click selects it, then at the block pressed.
 */
export function followedOnClick(context: InputContext, gesture: PressGesture): string | undefined {
  const host = context.host;
  const pressed = gesture.id ?? gesture.frame;
  const member = context.state.modifiers.command && gesture.id !== undefined
    ? host.target(gesture.anchor)
    : undefined;
  for (const id of [member, pressed]) {
    if (id !== undefined && followsOnClick(context, id)) return id;
  }
  return undefined;
}

/**
 * Whether a still click on block `id` follows its link now (#1253), by the modifiers held. A
 * read-only board is only viewed.
 */
export function followsOnClick(context: InputContext, id: string): boolean {
  const host = context.host;
  if (host.linked?.(id) !== true || host.followLink === undefined) return false;
  return linkClickAction({
    linked: true,
    viewing: boardReadOnly(context),
    command: context.state.modifiers.command,
    shift: context.state.modifiers.shift,
    alt: context.state.modifiers.alt,
    editingText: host.editingBlock?.() === id,
    press: "click",
  }) === "follow";
}

/**
 * Ctrl (Cmd on macOS) and a click on a block inside a group the selection has not entered
 * (#992, ADR-0239): that block, not its group, is added to the selection or taken out of it,
 * and the group leaves the selection, so with nothing else selected the block is selected
 * alone. Shift keeps to the group. False, leaving the click as it was, for a block in no group.
 */
export function clickMember(context: InputContext, gesture: PressGesture): boolean {
  const host = context.host;
  if (!context.state.modifiers.command || context.state.modifiers.shift || gesture.inside) {
    return false;
  }
  const group = gesture.id;
  if (group === undefined || host.selectable === undefined) return false;
  const member = host.target(gesture.anchor);
  if (member === undefined || member === group) return false;
  const selection = host.selection();
  host.select(
    selection.includes(member)
      ? selection.filter((id) => id !== member)
      : [...selection.filter((id) => id !== group), member],
  );
  return true;
}

/**
 * A click on a connector: selects it alone, or with Shift or Ctrl adds it to the selection or
 * takes it out (#44).
 */
export function clickConnector(context: InputContext, id: string, additive: boolean): void {
  const host = context.host;
  if (!additive) {
    if (host.selection().length > 0) host.select([]);
    host.selectConnectors([id]);
    return;
  }
  const selected = host.connectorSelection();
  host.selectConnectors(
    selected.includes(id) ? selected.filter((other) => other !== id) : [...selected, id],
  );
}

/**
 * Starts timing a press for a long press (#162): once LONG_PRESS_MS pass with the press still
 * under way and the pointer within DRAG_THRESHOLD, the cursor turns to the crosshair and the
 * press's drag draws a precise marquee.
 */
function startLongPress(context: InputContext, press: Gesture, marquee: boolean): void {
  const after = context.host.after ?? pageTimer;
  const still = () => context.gesture() === press;
  context.longPress.start(after, press, marquee, still, () => context.setCursor("crosshair"));
}
