/// <reference lib="dom" />
/**
 * @module
 * The tool rail on its own (#145): the app's `RailColumn` over an empty canvas, its state the
 * app's board store, every press recorded in RAIL_RUNS for the plays and picking its tool in the
 * store as the app's command does. A story chooses which slots it draws (the app's, or the app's
 * with choices in the sticky's and the frame's flyouts), how tall the window is, the undo and
 * redo depth, and the tool in use. The sticky's choices are a fixture, the colors of #150; the
 * frame's are the plugin's own, the nine presets as the reference whiteboard's tiles; on the app's
 * own rail only More blocks opens a flyout, with New sub board and Link a board (ADR-0072).
 */
// The app's plugin packages join first, so the rail holds the kinds a plugin hands in (ADR-0364).
import "./pluginComposition.ts";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { TOOL_INPUT, TOOL_LOCK_INPUT } from "@notorious/commands";
import { blockDefinition } from "@notorious/model/blocks";
import { DEFAULT_PEN_PRESETS } from "@notorious/protocol";
import { lockableTool, type Tool } from "@notorious/canvas";
import { followTool, pickTool } from "../../packages/app/src/boardPort.ts";
import { viewsInOrder } from "../../packages/app/src/blocks/registry.ts";
import type { BlockKindView, ToolVariant } from "../../packages/app/src/blocks/shared/contract.ts";
import { BannerLaneHost } from "../../packages/app/src/bannerSlot.tsx";
import { CanvasInsets } from "../../packages/app/src/canvasInsets.ts";
import { RailColumn } from "../../packages/app/src/railColumn.tsx";
import { storeRailLayout } from "../../packages/app/src/railLayoutStore.ts";
import type { RailLayoutActions } from "../../packages/app/src/railLayoutActions.ts";
import { useBoardStore } from "../../packages/app/src/store/boardStore.ts";
import { WheelChoiceBanner } from "../../packages/app/src/wheelChoiceBanner.tsx";
import { BANNER_DEVICE, forgetWheelAsked } from "./wheelBannerStory.tsx";
import {
  type PageCall,
  RAIL_SLOTS,
  type RailSlot,
  railSlots,
} from "../../packages/app/src/toolSlots.ts";

/**
 * The rail story's arguments.
 */
export interface RailStoryArgs {
  /**
   * The app's slots, or the app's with choices in the sticky's and the frame's flyouts.
   */
  readonly slots: "app" | "with-choices";
  /**
   * The window's height in pixels, or 0 for the full height.
   */
  readonly height: number;
  readonly undo: number;
  readonly redo: number;
  readonly tool: Tool;
  /**
   * Whether the tool starts locked (#175).
   */
  readonly locked?: boolean;
  /**
   * A flyout drawn open from the start, by slot id, or "" for none.
   */
  readonly flyout?: string;
  /**
   * How the layout starts (#207): `panel` has the More tools panel open, `reordered` has Frame
   * second and the note unpinned, `full` pins every tool (More blocks and the rest, which a fresh
   * rail leaves to the panel); a fresh rail otherwise: the reference whiteboard's seven.
   */
  readonly layout?: "" | "panel" | "reordered" | "full";
  /**
   * The window's width in pixels, or 0 for the full width (#3968).
   */
  readonly width?: number;
  /**
   * Whether the one-time scroll wheel banner is asked on this board's lane, as on a device that
   * has not been asked yet (#3968), so a story can check it against the open panel.
   */
  readonly wheelHint?: boolean;
}

/**
 * Every press the rail ran, oldest first, for the plays to read.
 */
export const RAIL_RUNS: PageCall[] = [];

/**
 * Three sticky colors, as the sticky's flyout will offer the reference whiteboard's sixteen (#150).
 */
const STICKY_COLORS: readonly ToolVariant[] = Object.freeze([
  { id: "yellow", icon: "sticky-note", label: "Yellow" },
  { id: "pink", icon: "sticky-note", label: "Pink" },
  { id: "blue", icon: "sticky-note", label: "Blue" },
]);

/**
 * The kinds' views with choices in the sticky's and the frame's flyouts.
 */
function viewsWithChoices(): BlockKindView[] {
  const choices = new Map<string, readonly ToolVariant[]>([
    ["sticky", STICKY_COLORS],
  ]);
  return viewsInOrder().map((view) => {
    const variants = choices.get(view.kind);
    const tool = view.tool;
    return variants === undefined || tool === null
      ? view
      : { ...view, tool: { ...tool, variants } };
  });
}

/**
 * The layout actions of the story's rail, over the board store and a storage kept in memory.
 */
let layout: RailLayoutActions = storeRailLayout(null, RAIL_SLOTS);

/**
 * What the story's rail kept, which a reload of the story reads back.
 */
export const RAIL_KEPT = new Map<string, string>();

/**
 * Makes the layout actions for a story's slots, reading what was kept before.
 */
function layoutFor(slots: readonly RailSlot[]): RailLayoutActions {
  return storeRailLayout({
    getItem: (key) => RAIL_KEPT.get(key) ?? null,
    setItem: (key, value) => void RAIL_KEPT.set(key, value),
  }, slots);
}

/**
 * Starts the layout as a story asks: with the panel open, or reordered with Frame second and the
 * note unpinned.
 */
function startLayout(
  actions: RailLayoutActions,
  how: "" | "panel" | "reordered" | "full",
  slots: readonly RailSlot[],
): void {
  // The layout is the device's, which a story before this one may have left changed or open.
  actions.reset();
  actions.setPanelOpen(how === "panel");
  if (how === "full") {
    for (const slot of slots) actions.pin(slot.id);
    return;
  }
  if (how !== "reordered") return;
  for (const slot of slots) actions.pin(slot.id);
  actions.unpin("note");
  const frame = viewsInOrder().find((view) => blockDefinition(view.kind)?.canContain === true);
  if (frame === undefined) return;
  const order = actions.pinned.filter((id) => id !== frame.kind);
  actions.reorder([order[0] ?? "select", frame.kind, ...order.slice(1)]);
}

/**
 * Runs a layout command as the app's handlers do, the same operations and refusals; answers
 * whether the call was one.
 */
function runLayoutCall(call: PageCall): boolean {
  const input = typeof call.input === "object" && call.input !== null ? call.input : {};
  const tool = Reflect.get(input, "tool");
  switch (call.command) {
    case "app.tool.pin":
      layout.pin(tool);
      return true;
    case "app.tool.unpin":
      layout.unpin(tool);
      return true;
    case "app.tool.reorder":
      layout.reorder(Reflect.get(input, "tools"));
      return true;
    case "app.tool.reset_layout":
      layout.reset();
      return true;
    case "app.tool.panel":
      layout.setPanelOpen(Reflect.get(input, "visible") ?? !layout.panelOpen);
      return true;
    default:
      return false;
  }
}

/**
 * Runs what the rail asks: records it, and picks the tool as the app's command does.
 */
function runFromRail(call: PageCall): void {
  RAIL_RUNS.push(call);
  if (runLayoutCall(call)) return;
  if (call.command === "app.tool.lock") {
    // As the app's command: Select and Hand have nothing to lock (#175).
    const store = useBoardStore.getState();
    if (!lockableTool(store.tool)) return;
    const locked = TOOL_LOCK_INPUT.read(call.input, "input").locked ??
      !store.toolLocked;
    store.setTool(store.tool, locked);
    return;
  }
  if (call.command !== "app.tool.set") return;
  const { tool, locked } = TOOL_INPUT.read(call.input, "input");
  pickTool(
    { setTool: (picked, _, lock) => followTool(picked, lock) },
    tool,
    undefined,
    locked,
  );
}

/**
 * The rail over an empty canvas, as the story's arguments set it up.
 */
export function RailStory(args: RailStoryArgs): ReactNode {
  const surface = useRef<HTMLDivElement>(null);
  const insets = useMemo(() => new CanvasInsets(), []);
  const slots = useMemo(
    () => args.slots === "with-choices" ? railSlots(viewsWithChoices()) : RAIL_SLOTS,
    [args.slots],
  );
  const [ready, setReady] = useState(false);
  useEffect(() => {
    RAIL_RUNS.length = 0;
    const store = useBoardStore.getState();
    store.reset();
    RAIL_KEPT.clear();
    layout = layoutFor(slots);
    startLayout(layout, args.layout ?? "", slots);
    store.setTool(args.tool, args.locked === true);
    store.setHistory({ undo: args.undo, redo: args.redo });
    // A device that was never asked about the wheel, for the stories that show the banner.
    forgetWheelAsked();
    if (args.flyout !== undefined && args.flyout !== "") {
      store.openFlyout({ slot: args.flyout, focus: false });
    }
    setReady(true);
  }, [
    args.tool,
    args.locked,
    args.undo,
    args.redo,
    args.flyout,
    args.layout,
    slots,
  ]);
  return (
    <div
      style={{
        height: args.height > 0 ? args.height : "100vh",
        ...(args.width !== undefined && args.width > 0 ? { width: args.width } : {}),
        display: "flex",
      }}
    >
      <div className="nui-workspace" style={{ flex: "1 1 auto" }}>
        <main
          className="nui-lifted"
          style={{ display: "flex", flex: "1 1 auto" }}
        >
          <div
            ref={surface}
            className="nui-canvas"
            role="region"
            aria-label="Rail story board"
            tabIndex={-1}
            data-rail-story={ready ? "ready" : "starting"}
            style={{ flex: "1 1 auto", outline: "none" }}
          >
            {ready
              ? (
                <RailColumn
                  insets={insets}
                  run={runFromRail}
                  surface={surface}
                  slots={slots}
                  smartDrawing={false}
                  preference={() => {}}
                  penPresets={DEFAULT_PEN_PRESETS}
                  penCommand={() => {}}
                />
              )
              : null}
            {ready && args.wheelHint === true
              ? (
                <>
                  <BannerLaneHost insets={insets} surface={surface} />
                  <WheelChoiceBanner storage={BANNER_DEVICE} />
                </>
              )
              : null}
          </div>
        </main>
      </div>
    </div>
  );
}
