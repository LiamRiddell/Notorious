/**
 * @module
 * The tool rail with Undo and Redo under it, down the canvas's left edge, `chrome-inset` 8 in and
 * centered top to bottom, as in the reference whiteboard (#145, fiveStars 02), gliding to its new
 * place when a tool is pinned or unpinned (railGlide.ts): the kit's ToolRail (ADR-0076). On a short
 * window nothing scrolls: the lowest tools fold into More tools and come back as room returns
 * (railFold.ts), still 44 pixels apart, and Undo and Redo stay under them. The rail
 * registers its rectangle with the board's insets, so the context toolbar keeps clear of it. The
 * rail draws the person's own layout (#207, ADR-0256): the pinned tools in their order, the
 * More tools panel beside it, and a 2 pixel insertion line while a button is dragged to a new
 * place. The board screen and the Storybook harness draw this same column from the board store,
 * each with its own command runner.
 */
import { memo, type ReactNode, useCallback, useMemo, useRef, useState } from "react";
import type { CanvasInsets } from "./canvasInsets.ts";
import { useCanvasInset } from "./canvasInsetHook.ts";
import { useBoardStore } from "./store/boardStore.ts";
import { focusBoard as focusBoardStop } from "./boardFocus.ts";
import type { PenPresets } from "@notorious/protocol";
import type { PenCommand } from "./railPresets.ts";
import { ToolRail } from "./toolRail.tsx";
import { ToolsPanel } from "./toolsPanel.tsx";
import { useLeaving } from "./menuExit.ts";
import { useRailGlide } from "./railGlide.ts";
import { foldedSlots, useRailFold } from "./railFold.ts";
import { type PageCall, RAIL_SLOTS, type RailSlot, SELECT_SLOT } from "./toolSlots.ts";
import { usePagePluginVersion } from "./pagePlugins.ts";
import { shownSlots } from "./blocks/pluginRows.ts";
import {
  boardDropPoint,
  type ClientPoint,
  dragSource,
  gapLine,
  RailDrag,
  railGap,
  type RailRect,
  reorderSource,
} from "./railDrag.ts";
import { movedTo } from "./railLayout.ts";
import { zoomUnder } from "./railGhost.ts";
import { railSlotsFor } from "./railLayoutStore.ts";

/**
 * A read-only board's slots: Select and Hand alone (#237).
 */
const READ_ONLY_SLOTS: readonly RailSlot[] = Object.freeze([SELECT_SLOT]);

/**
 * Where the insertion line is drawn, from the top left of the rail's column.
 */
interface InsertionLine {
  readonly top: number;
  readonly left: number;
  readonly width: number;
}

/**
 * The rail's tool buttons on the page, top to bottom.
 */
function buttonRects(rail: HTMLElement | null): { ids: string[]; rects: RailRect[] } {
  const buttons = [...(rail?.querySelectorAll<HTMLButtonElement>("button[data-tool]") ?? [])];
  return {
    ids: buttons.map((button) => button.dataset["tool"] ?? ""),
    rects: buttons.map((button) => button.getBoundingClientRect()),
  };
}

/**
 * The host of a drag of a rail button (#207): the insertion line shown over the rail, and a drop
 * on the rail that runs `app.tool.reorder` with the tool moved to the gap.
 */
function useRailReorder(
  rail: React.RefObject<HTMLDivElement | null>,
  run: (call: PageCall) => void,
): {
  readonly line: InsertionLine | null;
  readonly railOver: (slot: string, client: ClientPoint | null) => void;
  readonly railDrop: (slot: string, client: ClientPoint) => boolean;
} {
  const [line, setLine] = useState<InsertionLine | null>(null);
  const railOver = useCallback((_: string, client: ClientPoint | null) => {
    const { rects } = buttonRects(rail.current);
    const gap = client === null ? null : railGap(rects, client);
    const drawn = gap === null ? null : gapLine(rects, gap);
    const origin = rail.current?.getBoundingClientRect();
    setLine(
      drawn === null || origin === undefined ? null : {
        top: drawn.y - origin.top - 1,
        left: drawn.left - origin.left,
        width: drawn.right - drawn.left,
      },
    );
  }, [rail]);
  const railDrop = useCallback((slot: string, client: ClientPoint) => {
    const { ids, rects } = buttonRects(rail.current);
    const gap = railGap(rects, client);
    if (gap === null) return false;
    const moved = movedTo(ids, slot, gap);
    if (moved.ok) run({ command: "app.tool.reorder", input: { tools: moved.layout } });
    return true;
  }, [rail, run]);
  return { line, railOver, railDrop };
}

/**
 * A press on the rail that may drag: a slot that adds blocks, or a choice in its flyout, carries
 * a block onto the board (#534, ADR-0214); any slot's own button, let go over the rail, moves
 * (#207). A read-only board, or a rail with no way to read the board under the pointer, drags
 * nothing.
 */
function useRailDrag(
  slots: readonly RailSlot[],
  run: (call: PageCall) => void,
  surface: React.RefObject<HTMLDivElement | null>,
  fromScreen: ((client: ClientPoint) => ClientPoint | undefined) | undefined,
  reorder: Pick<ReturnType<typeof useRailReorder>, "railOver" | "railDrop"> | null,
): (event: React.PointerEvent<HTMLDivElement>) => void {
  return useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !event.isPrimary) return;
    const store = useBoardStore.getState();
    const adds = fromScreen === undefined
      ? null
      : dragSource(event.target, slots, store.flyout?.slot ?? null, store.railChoices);
    const source = adds ?? (reorder === null ? null : reorderSource(event.target));
    if (source === null) return;
    const page = event.currentTarget.ownerDocument;
    new RailDrag(source, { x: event.clientX, y: event.clientY }, {
      boardAt: (client) =>
        fromScreen === undefined
          ? null
          : boardDropPoint<Element>(page, surface.current, client, fromScreen),
      run,
      zoom: (client) => zoomUnder(fromScreen, client),
      surface: () => surface.current?.getBoundingClientRect() ?? null,
      ...(reorder === null ? {} : reorder),
    }, page);
  }, [slots, run, surface, fromScreen, reorder]);
}

/**
 * The rail column over a canvas, its presses run by `run`.
 */
export const RailColumn = memo(function RailColumn(
  props: {
    readonly insets: CanvasInsets | null;
    readonly run: (call: PageCall) => void;
    readonly surface: React.RefObject<HTMLDivElement | null>;
    /**
     * Every slot the rail can draw, the app's by default; the person's layout picks and orders
     * the ones drawn.
     */
    readonly slots?: readonly RailSlot[];
    /**
     * A read-only board's rail (#237): the Select and Hand slot alone, with no Undo and Redo.
     */
    readonly readOnly?: boolean;
    /**
     * The board point under a page point (#534), for a block dragged from the rail; nothing is
     * dragged from the rail onto the board without it.
     */
    readonly fromScreen?: (client: ClientPoint) => ClientPoint | undefined;
    /**
     * Whether the device's Smart drawing preference is on, for the Pen flyout's last row (#168).
     */
    readonly smartDrawing?: boolean;
    /**
     * Sets a device preference through the core; without it the Pen flyout has no Smart drawing
     * row.
     */
    readonly preference?: (name: string, value: string) => void;
    /**
     * The pen's presets and the command that changes them, for the Pen flyout (#1100).
     */
    readonly penPresets?: PenPresets;
    readonly penCommand?: PenCommand;
  },
): ReactNode {
  const tool = useBoardStore((state) => state.tool);
  const locked = useBoardStore((state) => state.toolLocked);
  const flyout = useBoardStore((state) => state.flyout);
  const chosen = useBoardStore((state) => state.railChoices);
  const recent = useBoardStore((state) => state.railRecent);
  const history = useBoardStore((state) => state.history);
  const pinned = useBoardStore((state) => state.railPinned);
  const panelOpen = useBoardStore((state) => state.toolsPanelOpen);
  // The panel is kept one beat after it closes, however it closes, for its exit (menuExit.ts).
  const panel = useLeaving(panelOpen && props.readOnly !== true ? true : null);
  const { openFlyout, chooseVariant } = useBoardStore.getState();
  const { surface } = props;
  const focusBoard = useCallback(() => void focusBoardStop(document, surface.current), [surface]);
  const rail = useRef<HTMLDivElement>(null);
  const column = useRef<HTMLDivElement>(null);
  // A slot whose tool belongs to a plugin that is off is not on the rail, nor a flyout choice that
  // runs a hidden command (ADR-0357, #1560).
  const pluginVersion = usePagePluginVersion();
  const slotsGiven = props.slots ?? RAIL_SLOTS;
  const all = useMemo(
    () => shownSlots(slotsGiven),
    // The version changes whenever a plugin is turned on or off.
    [slotsGiven, pluginVersion],
  );
  const readOnly = props.readOnly === true;
  const slots = useMemo(
    () => readOnly ? READ_ONLY_SLOTS : railSlotsFor(all, pinned),
    [readOnly, all, pinned],
  );
  const reorder = useRailReorder(rail, props.run);
  const startDrag = useRailDrag(
    slots,
    props.run,
    surface,
    props.fromScreen,
    readOnly ? null : reorder,
  );
  // The rail and Undo and Redo under it run down the left edge, so the toolbar keeps right of it.
  useCanvasInset(props.insets, "tool-rail", "left", rail, surface);
  // A short window folds the lowest tools into More tools rather than scrolling (fiveStars 02).
  const folded = useRailFold(column, rail, slots);
  const shown = useMemo(() => foldedSlots(slots, folded), [slots, folded]);
  // Centered in the board's height, it glides to its new place when its slots change.
  useRailGlide(rail, shown);
  return (
    <div
      ref={column}
      data-rail-column=""
      data-rail-folded={folded > 0 ? folded : undefined}
      data-region="tools"
      className="pointer-events-none absolute top-[var(--chrome-inset)] bottom-[var(--chrome-inset)] start-[var(--chrome-inset)] z-[var(--z-float)] flex flex-col"
    >
      {
        // Two equal spacers center the rail in the column's height, as before; the top one is never
        // shorter than the board island over it (`island-size` and `chrome-gap`), so a short window
        // folds the rail's tools rather than covering Select with the breadcrumb (railFold.ts).
      }
      <div
        aria-hidden="true"
        data-rail-clearance=""
        className="pointer-events-none min-h-[calc(var(--island-size)+var(--chrome-gap))] flex-1 basis-0"
      />
      <div
        ref={rail}
        className="pointer-events-none relative flex min-h-0 flex-col self-start"
        onPointerDownCapture={startDrag}
      >
        <ToolRail
          slots={shown}
          readOnly={readOnly}
          active={tool}
          locked={locked}
          chosen={chosen}
          recent={recent}
          flyout={flyout}
          history={history}
          moreOpen={panelOpen}
          {...(props.smartDrawing === undefined ? {} : { smartDrawing: props.smartDrawing })}
          {...(props.preference === undefined ? {} : { preference: props.preference })}
          {...(props.penPresets === undefined ? {} : { penPresets: props.penPresets })}
          {...(props.penCommand === undefined ? {} : { penCommand: props.penCommand })}
          run={props.run}
          choose={chooseVariant}
          openFlyout={openFlyout}
          focusBoard={focusBoard}
        />
        {reorder.line === null ? null : (
          <div
            aria-hidden="true"
            data-rail-insertion=""
            className="pointer-events-none absolute z-[var(--z-panel)] h-[calc(var(--space-unit)*0.5)] rounded-full bg-selection"
            style={{ top: reorder.line.top, left: reorder.line.left, width: reorder.line.width }}
          />
        )}
      </div>
      <div aria-hidden="true" className="pointer-events-none flex-1 basis-0" />
      {
        // The panel spans the column's height, beside the rail, as the reference whiteboard's does
        // (fiveStars 07).
        panel.shown === null ? null : (
          <ToolsPanel
            slots={all}
            pinned={pinned ?? slots.map((slot) => slot.id)}
            run={props.run}
            leaving={panel.leaving}
          />
        )
      }
    </div>
  );
});
