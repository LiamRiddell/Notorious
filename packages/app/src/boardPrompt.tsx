/**
 * @module
 * The empty board's prompt box (docs/product/app-flows.md, S-BOARD-EMPTY): the kit's PromptBox
 * centered on the canvas, the one obvious place to start. Typing a line and pressing Enter
 * makes the board's first note with that line, which calculates at once; the quick-add buttons
 * place a note, a sticky or a frame; More makes a new sub board or links a board (ADR-0072),
 * or adds a starting point's blocks. The box goes away when the board has anything on it,
 * Escape or a press on the canvas hides it for this visit, and it comes back when the last
 * block is deleted. The wheel over the box moves the board, unless it scrolls the box's own
 * text. Its setup line opens Settings on Agents, where the address an agent connects to and the
 * models are.
 *
 * With a model set up (#1442) the box asks the board agent: the kit's switch at the start of the
 * field reads Ask agent, the placeholder "Describe what you want to plan", and Enter runs
 * `app.chat.send` with what was typed, which opens the agent chat floating (when it was a bar or
 * closed) and sends it; the field empties for the next request. Tab, or
 * a press on the switch, flips it to Note, where Enter makes a note as without a model.
 */
import {
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Nui, type NuiQuickAdd } from "@notorious/ui/kit";
import { translate as say, useTranslate } from "./language.ts";
import { type MenuEntry, PopupMenu } from "./overlays.tsx";
import { useAppStore } from "./store/appStore.ts";
import type { BlockKind } from "@notorious/model/blocks";
import type { ViewCommandName } from "@notorious/commands";
import type { PluginRowCommand } from "./blocks/shared/contract.ts";
import type { PageCall } from "./toolSlots.ts";
import { viewOf, viewsInOrder } from "./blocks/registry.ts";
import { type BlocksSeen, blocksSeenAfter, takesKeyboard } from "./startCardFocus.ts";
import { shownStartingPoints, type StartingPoint } from "./startingPoints.ts";
import { RAIL_SLOTS, type RailSlot } from "./toolSlots.ts";
import { WithMessages } from "./withMessages.tsx";
import { commandIsShown, kindIsShown } from "./blocks/pluginRows.ts";
import { usePagePluginVersion } from "./pagePlugins.ts";

/**
 * The kinds the quick-add row offers, in its order, with the short name each button shows.
 */
const QUICK_KINDS: readonly (readonly [BlockKind, string])[] = [
  ["note", "Note"],
  ["sticky", "Sticky"],
  ["frame", "Frame"],
];

/**
 * The quick-add buttons, each with the icon and the key of its kind's tool on the rail: the
 * same slots Settings lists its tool keys from, so a hint never teaches a letter the board does
 * not run (#463). With single-key shortcuts off the letters run nothing, so no key is shown. A
 * kind with no slot on the rail is left out, and so is a kind whose plugin is off (#1560).
 */
export function quickAdds(
  singleKeys: boolean,
  slots: readonly RailSlot[] = RAIL_SLOTS,
): NuiQuickAdd[] {
  return QUICK_KINDS.flatMap(([kind, label]): NuiQuickAdd[] => {
    if (!kindIsShown(kind)) return [];
    const face = slots.find((slot) => slot.tools.includes(kind))?.face(kind);
    if (face === undefined) return [];
    const kbd = singleKeys ? face.key : undefined;
    return [{ label, value: kind, icon: face.icon, ...(kbd === undefined ? {} : { kbd }) }];
  });
}

/**
 * What the prompt box asks the board to do.
 */
export interface PromptActions {
  /**
   * Makes the first note, holding what was typed.
   */
  addNote(text: string): void;
  /**
   * Asks the board agent what was typed, through the agent chat (#1442): `app.chat.send`.
   */
  ask(text: string): void;
  add(kind: BlockKind): void;
  addStart(point: StartingPoint): void;
  /**
   * Runs a way to make a kind with no add tool of its own (New sub board, Link a board), with
   * no point, so the block goes in the middle of the view.
   */
  make(command: ViewCommandName | PluginRowCommand): void;
}

/**
 * The command call that asks the board agent `question` through the agent chat (#1442): the chat
 * opens floating when it was a bar or closed, then sends it.
 */
export function askCall(question: string): PageCall {
  return { command: "app.chat.send", input: { text: question } };
}

/**
 * Whether the box shows: the board's blocks have arrived and there are none, and it was not
 * hidden this visit.
 */
export function promptShown(loaded: boolean, blocks: number, hidden: boolean): boolean {
  return loaded && blocks === 0 && !hidden;
}

/**
 * The More menu: the ways to make a kind with no add tool of its own (New sub board and Link a
 * board), the vault's templates, then the starting points that put something on the board. A way
 * whose command belongs to a plugin that is off, and a starting point holding a kind or lines
 * whose plugin is off, are left out (#1560).
 */
export function moreEntries(
  addStart: (point: StartingPoint) => void,
  make: (command: ViewCommandName | PluginRowCommand) => void = () => {},
): MenuEntry[] {
  const rows = viewsInOrder().flatMap((view) => view.makes);
  const makes = rows.filter((row) => commandIsShown(row.command)).map((row): MenuEntry => ({
    label: row.label,
    icon: row.icon,
    description: row.description,
    run: () => make(row.command),
  }));
  // The vault's own templates (#228), placed from their list.
  const templates: MenuEntry = {
    label: say("boardPrompt.templates"),
    icon: "layout-dashboard",
    description: say("boardPrompt.templatesDescription"),
    run: () => make("app.templates.open"),
  };
  const templated = commandIsShown("app.templates.open") ? [templates] : [];
  return [...makes, ...templated, ...startEntries(addStart)];
}

/**
 * The starting points that put something on the board.
 */
function startEntries(addStart: (point: StartingPoint) => void): MenuEntry[] {
  const shown = (point: StartingPoint) =>
    point.blocks.length > 0 && point.blocks.every((block) => kindIsShown(block.kind)) &&
    ((point.links ?? []).length === 0 || commandIsShown("board.connector.add"));
  return shownStartingPoints().filter(shown).map((point) => ({
    label: point.label,
    icon: point.icon,
    ...(point.tone === undefined ? {} : { tone: point.tone }),
    description: point.description,
    run: () => addStart(point),
  }));
}

/**
 * Keeps the box's hidden state for this visit: hidden by Escape or a press on the canvas, and
 * shown again once the board has had blocks and is empty again.
 */
export function usePromptHidden(blocks: number): [boolean, () => void] {
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    if (blocks > 0) setHidden(false);
  }, [blocks]);
  return [hidden, () => setHidden(true)];
}

/**
 * Whether `board` has had a block since it was opened here. The card that comes back because an
 * undo or a delete emptied the board must not take the keyboard from the canvas, or the next Redo
 * goes into the card's field and the person's redo is lost; a board opened empty takes it.
 */
export function useBoardHadBlocks(board: string, blocks: number): boolean {
  const seen = useRef<BlocksSeen>({ board, had: false });
  seen.current = blocksSeenAfter(seen.current, board, blocks);
  return seen.current.had;
}

/**
 * The parts of a wheel that decide whether the box's text keeps it.
 */
export interface PromptWheel {
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly deltaX: number;
  readonly deltaY: number;
}

/**
 * Whether a wheel over the box stays with its text: a plain wheel, mostly up or down, over a
 * field whose text is taller than the field, so it scrolls the text. Every other wheel goes to
 * the board (#574): Ctrl+wheel or a pinch zooms, a sideways wheel pans, and a wheel over text
 * that fits, or over the buttons, scrolls the board.
 */
export function textKeepsWheel(
  wheel: PromptWheel,
  text: { readonly scrollHeight: number; readonly clientHeight: number } | null,
): boolean {
  if (text === null || wheel.ctrlKey || wheel.metaKey) return false;
  if (!(Math.abs(wheel.deltaY) > Math.abs(wheel.deltaX))) return false;
  return text.scrollHeight > text.clientHeight;
}

/**
 * Hands the wheel over the box to the board through `listenToSurface`, except a wheel that
 * scrolls the box's own text. Answers the ref for the box's element.
 */
function useBoardWheel(
  listenToSurface: ((element: HTMLElement) => () => void) | undefined,
): RefObject<HTMLDivElement | null> {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = box.current;
    if (element === null || listenToSurface === undefined) return;
    // In the capture phase, so a wheel the text keeps stops here, before the board's listener on
    // the box hears it; the text then scrolls as the browser scrolls it.
    const keepText = (event: WheelEvent) => {
      const field = event.target instanceof Element ? event.target.closest("textarea") : null;
      if (textKeepsWheel(event, field)) event.stopPropagation();
    };
    element.addEventListener("wheel", keepText, { capture: true });
    const stop = listenToSurface(element);
    return () => {
      stop();
      element.removeEventListener("wheel", keepText, { capture: true });
    };
  }, [listenToSurface]);
  return box;
}

/**
 * The prompt box, centered on the canvas; presses around it fall through to the canvas, and
 * the wheel over it moves the board.
 */
export function BoardPrompt(props: BoardPromptProps): ReactNode {
  return (
    <WithMessages slice="boardPrompt">
      <PromptLayer {...props} />
    </WithMessages>
  );
}

/**
 * What the prompt box is given.
 */
export interface BoardPromptProps {
  readonly actions: PromptActions;
  readonly onClose: () => void;
  /**
   * Whether the field takes the keys at once: not while the board's name is being typed.
   */
  readonly autoFocus: boolean;
  /**
   * Whether a model is set up, so the box asks the board agent (#1442); it makes notes when absent.
   */
  readonly agents?: boolean;
  /**
   * Lets the wheel over an element move the board as over the canvas; answers the function
   * that stops it. Without it the box keeps its wheel.
   */
  readonly listenToSurface?: (element: HTMLElement) => () => void;
}

/**
 * The setup line's press: Settings on Agents, which holds the address an agent connects to and
 * the models, so the box repeats none of it in a dialog of its own (#1214).
 */
export function openAgentSetup(): void {
  useAppStore.getState().openSettings("agents");
}

/**
 * Gives the box the keyboard once `autoFocus` turns on after having been off (a new board's name
 * was being typed, #2053): the kit's box takes the keyboard only as it mounts, so the card that
 * was drawn without it takes it when the name is done, unless the keyboard has gone to something
 * the person chose meanwhile (it is on the page's body only when nothing has it).
 */
function useTakeKeyboardWhenFree(box: RefObject<HTMLElement | null>, autoFocus: boolean): void {
  const was = useRef(autoFocus);
  useEffect(() => {
    const before = was.current;
    was.current = autoFocus;
    if (!takesKeyboard(before, autoFocus, document.activeElement, document.body)) return;
    box.current?.querySelector<HTMLElement>("textarea, input")?.focus({ preventScroll: true });
  }, [autoFocus, box]);
}

/**
 * The prompt box and what it opens, once its messages are in.
 */
function PromptLayer(props: BoardPromptProps): ReactNode {
  // The card sits just above the empty board and under the rail column and its panels (the
  // Tools list opens over it), which are on the float layer.
  const translate = useTranslate();
  // The quick adds and More follow the plugins: a switch in Labs draws the box again (#1560).
  usePagePluginVersion();
  const [more, setMore] = useState<HTMLElement | null>(null);
  const singleKeys = useAppStore((state) => state.app?.preferences?.singleKeys !== "off");
  const agents = props.agents === true;
  const [typed, setTyped] = useState("");
  const box = useBoardWheel(props.listenToSurface);
  useTakeKeyboardWhenFree(box, props.autoFocus);
  return (
    <div
      className="pointer-events-none absolute inset-0 z-[var(--z-local-raise)] flex items-center justify-center px-[var(--space-6)]"
      data-prompt-layer=""
    >
      <div
        ref={box}
        className="pointer-events-auto w-full max-w-[var(--prompt-box-width)]"
        data-prompt-box=""
      >
        <Nui.PromptBox
          agents={agents}
          quickAdd={quickAdds(singleKeys)}
          // A double click on the empty board adds nothing (ADR-0417 P6): the tools make blocks.
          hints={translate("boardPrompt.hints")}
          autoFocus={props.autoFocus}
          onSetup={openAgentSetup}
          moreOpen={more !== null}
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
          onSubmit={(text, mode) => {
            // The kit reads Ask only with a model set up; a request empties the field, while a
            // note lands on the board and the box goes with it.
            if (mode === "ask" && agents) {
              props.actions.ask(text);
              setTyped("");
            } else props.actions.addNote(text);
          }}
          onQuickAdd={(value) => {
            // Only a kind the board knows and adds with a tool is added; anything else the box
            // sends, a board link (which needs its board) included, is ignored.
            const view = viewOf(value);
            const placeable = view !== undefined && view.definition.fields.points !== true;
            if (placeable && view.tool !== null) props.actions.add(view.kind);
          }}
          onMore={() => {
            // More is the button just pressed; the menu opens against it.
            const button = document.activeElement;
            setMore(button instanceof HTMLElement ? button : document.body);
          }}
          onClose={props.onClose}
        />
      </div>
      {more === null ? null : (
        <div className="pointer-events-auto">
          <PopupMenu
            at={{ x: 0, y: 0 }}
            anchor={more}
            entries={moreEntries(props.actions.addStart, props.actions.make)}
            label={translate("boardPrompt.more")}
            width={320}
            onClose={() => setMore(null)}
          />
        </div>
      )}
    </div>
  );
}
