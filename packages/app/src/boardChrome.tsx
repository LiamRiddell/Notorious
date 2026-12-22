/**
 * @module
 * The floating chrome over a board besides the tool rail, as the reference whiteboard places it and
 * the kit draws it (ADR-0046, ADR-0076): who else is here at the top end (the people bar,
 * `peopleBar.tsx`, #151), and the zoom
 * card at the bottom end (the kit's ZoomControl `card`, named Canvas controls, #133) with Fit to
 * screen, Zoom out, the level opening the zoom menu (zoomMenu.tsx, #137), Zoom in, Help opening
 * the Help menu and the minimap's toggle, the minimap above it. Below 1024 pixels wide the minimap
 * hides on its own and its toggle shows it for now. Each press runs a registered view command
 * through the runner it is given, and each part registers its rectangle
 * with the board's insets, so the context toolbar keeps clear of it. The board screen and the
 * Storybook harness draw these same parts from the board store.
 *
 * ```mermaid
 * flowchart LR
 *   STORE["Board store: peers, zoom level, minimap shown"] --> PRESENCE["People bar, top end"]
 *   STORE --> ZOOM["ZoomControl card, bottom end"]
 *   ZOOM -->|"Fit, Zoom in, Zoom out, the menu's rows, the minimap toggle"| RUN["run: a view command"]
 *   PRESENCE -->|"Follow, Go to their cursor"| RUN
 *   PRESENCE & ZOOM --> INSETS["The board's insets"]
 * ```
 */
import { type ReactNode, type RefObject, useEffect, useRef, useState } from "react";
import { MAX_ZOOM, MIN_ZOOM } from "@notorious/canvas";
import { Nui } from "@notorious/ui/kit";
import type { CanvasInsets } from "./canvasInsets.ts";
import { useCanvasInset } from "./canvasInsetHook.ts";
import {
  BOTTOM_END_INSET_CLASSES,
  ISLAND_CLASSES,
  TOP_END_INSET_CLASSES,
} from "./islandClasses.ts";
import { ZoomMenu } from "./zoomMenu.tsx";
import { IslandTooltips } from "./islandTooltips.tsx";
import { translate, useTranslate } from "./language.ts";
import { PeopleBar } from "./peopleBar.tsx";
import { BoardIsland } from "./boardIsland.tsx";
import { APP_KEY_MAP } from "./keyboard/appKeys.ts";
import { type MenuEntry, PopupMenu } from "./overlays.tsx";
import { useLeaving } from "./menuExit.ts";
import { holdLevelLoading } from "./levelLoading.ts";
import { MinimapSwap } from "./minimapSwap.tsx";
import { minimapShows, shownPercent, useBoardStore, viewPending } from "./store/boardStore.ts";
import type { PageCall } from "./toolSlots.ts";

/**
 * The zoom card's id, from which the kit names its level button (`board-zoom-level`) and the
 * minimap's toggle (`board-zoom-minimap`).
 */
export const ZOOM_ID = "board-zoom";

/**
 * The Help menu's rows behind the canvas controls' ?, each a registered command with its key.
 */
export function helpEntries(run: (call: PageCall) => void): MenuEntry[] {
  const kbd = APP_KEY_MAP.label("app.help.shortcuts", {});
  return [{
    label: translate("chr.shortcuts"),
    icon: "keyboard",
    ...(kbd === undefined ? {} : { kbd }),
    run: () => run({ command: "app.help.shortcuts", input: {} }),
  }];
}

/**
 * The widest window that is narrow: below 1024 pixels the minimap hides on its own (#133), as
 * the kit's `bp-sidebar-full` breakpoint hides it in BoardView.
 */
export const NARROW_WINDOW = "(max-width: 1023.98px)";

/**
 * Tells the board store whether the window is narrow, now and whenever that changes.
 */
export function useNarrowWindow(): void {
  useEffect(() => {
    if (typeof globalThis.matchMedia !== "function") return;
    const query = globalThis.matchMedia(NARROW_WINDOW);
    const tell = () => useBoardStore.getState().setNarrowWindow(query.matches);
    tell();
    query.addEventListener("change", tell);
    return () => query.removeEventListener("change", tell);
  }, []);
}

/**
 * The people island at the top end (ADR-0462): who else is on the board (#151), whose avatars'
 * menus run view commands through `run`, then `trailing` (the Comments button, #209), in ONE
 * island of the one island system: 48 tall, 40 px controls, `chrome-inset` 8 from the card's
 * edge. With nobody else here the island holds the Comments button alone. Nothing is drawn while
 * nobody else is here and there is nothing after them. Presenting has no button here: it is the
 * presentations plugin's command, and the plugin offers it beside Comments (`presenceTrailing`); the
 * island holds nothing it draws as empty, so a board with no frame and no Comments shows no island.
 */
export function BoardPresence(
  props: {
    readonly insets: CanvasInsets | null;
    readonly surface: RefObject<HTMLDivElement | null>;
    readonly run: (call: PageCall) => void;
    readonly trailing?: ReactNode;
  },
): ReactNode {
  const peers = useBoardStore((state) => state.peers);
  const own = useBoardStore((state) => state.own);
  const drawn = peers.length > 0 || props.trailing !== undefined;
  // The context toolbar keeps clear of the group while it is drawn.
  const corner = useRef<HTMLDivElement>(null);
  useCanvasInset(props.insets, "corner", "none", corner, props.surface, drawn);
  // The board island at the top start corner is drawn with the top end's chrome (ADR-0462).
  if (!drawn) return <BoardIsland insets={props.insets} surface={props.surface} />;
  // Above the zoom card (z-float), so the list of everyone opens over the minimap.
  return (
    <>
      <BoardIsland insets={props.insets} surface={props.surface} />
      <div
        ref={corner}
        className={`pointer-events-none absolute ${TOP_END_INSET_CLASSES} z-[var(--z-panel)] flex items-center gap-[var(--chrome-gap)] *:pointer-events-auto`}
        data-board-presence=""
        data-region="people"
      >
        {peers.length === 0
          ? null
          : <PeopleBar peers={peers} own={own} run={props.run} after={props.trailing} />}
        {/* Its buttons' names and keys, below the island at the board's top (#1883). */}
        <IslandTooltips holder={corner} side="bottom" blocked={false} levelLabel="" />
        {props.trailing === undefined || peers.length > 0 ? null : (
          <div
            className={`${ISLAND_CLASSES} empty:hidden`}
            data-presence-trailing=""
          >
            {props.trailing}
          </div>
        )}
      </div>
    </>
  );
}

/**
 * The zoom level's text fades between the skeleton bar and the number over `duration-swap`, the
 * bar being a pseudo element of the level button (found by its `data-level`) so the card never
 * changes size. The duration and easing are important because the kit's own unlayered rule for a
 * toolbar button (`transition` over `duration-fast`, 120 ms) otherwise beats a layered utility; the
 * strip run read 120 ms before this (#3651). Each class is written whole so the style scan finds it.
 */
const LEVEL_SWAP =
  "[&_[data-level]]:relative [&_[data-level]]:transition-colors [&_[data-level]]:duration-[var(--duration-swap)]! " +
  "[&_[data-level]]:ease-[var(--ease-standard)]! motion-reduce:[&_[data-level]]:transition-none " +
  "[&_[data-level]]:after:absolute [&_[data-level]]:after:content-[''] [&_[data-level]]:after:left-1/2 [&_[data-level]]:after:top-1/2 " +
  "[&_[data-level]]:after:-translate-x-1/2 [&_[data-level]]:after:-translate-y-1/2 [&_[data-level]]:after:h-[var(--skeleton-bar)] " +
  "[&_[data-level]]:after:w-[calc(var(--skeleton-line)*2)] [&_[data-level]]:after:rounded-xs [&_[data-level]]:after:bg-skeleton " +
  "[&_[data-level]]:after:opacity-0 [&_[data-level]]:after:transition-opacity [&_[data-level]]:after:duration-[var(--duration-swap)] " +
  "motion-reduce:[&_[data-level]]:after:transition-none";

/**
 * While the level is not known its number is transparent and the bar shows.
 */
const LEVEL_PENDING = "[&_[data-level]]:text-transparent! [&_[data-level]_*]:text-transparent! " +
  "[&_[data-level]]:after:opacity-100!";

/**
 * The zoom card at the bottom end with its minimap above it. `map` is the board's own minimap,
 * drawn while it shows; an empty board's shows only the view (#141).
 */
export function BoardZoom(
  props: {
    readonly insets: CanvasInsets | null;
    readonly surface: RefObject<HTMLDivElement | null>;
    readonly run: (call: PageCall) => void;
    readonly map: ReactNode;
    /**
     * Whether the board has a start view (ADR-0088).
     */
    readonly startView?: boolean;
  },
): ReactNode {
  // Only the zoom level as shown: a pan changes the camera every frame and draws nothing here.
  const percent = useBoardStore(shownPercent);
  // Until the board's camera arrives the level is not known, so the card holds its size and draws
  // a skeleton instead of a guess (#3372).
  const pending = useBoardStore(viewPending);
  const visible = useBoardStore(minimapShows);
  const selected = useBoardStore((state) => state.selection.length > 0);
  const group = useRef<HTMLDivElement>(null);
  useCanvasInset(props.insets, "zoom", "none", group, props.surface);
  useNarrowWindow();
  return (
    <div
      ref={group}
      className={`pointer-events-none absolute ${BOTTOM_END_INSET_CLASSES} z-[var(--z-float)] *:pointer-events-auto`}
      data-board-zoom=""
      data-region="view"
    >
      <ZoomCard
        percent={percent}
        pending={pending}
        minimap={visible}
        run={props.run}
        map={props.map}
        startView={props.startView === true}
        selected={selected}
        tooltipHolder={group}
      />
    </div>
  );
}

/**
 * The kit's zoom card at a level in percent, its minimap shown or not, its menu open
 * from the level until a choice, Escape or a press outside closes it.
 */
export function ZoomCard(
  props: {
    readonly percent: number;
    /**
     * Whether the level is not known yet (the board has not arrived): the level and the minimap
     * draw as skeletons in their final size and swap over `duration-swap` (#3372).
     */
    readonly pending?: boolean;
    /**
     * The island its buttons' tooltips are placed in (#1883); none where nothing holds it (a story's
     * card alone).
     */
    readonly tooltipHolder?: RefObject<HTMLDivElement | null>;
    readonly minimap: boolean;
    readonly run: (call: PageCall) => void;
    readonly map: ReactNode;
    /**
     * Whether the board has a start view, which the menu's Go to start view glides to.
     */
    readonly startView?: boolean;
    /**
     * Whether anything is selected, which Zoom to selection needs.
     */
    readonly selected?: boolean;
  },
): ReactNode {
  const { run } = props;
  const translate = useTranslate();
  const pending = props.pending === true;
  // The minimap leaves toward the card over one beat before the card stops drawing it (design
  // 4.3.4); with reduced motion it goes at once.
  const mapShown = useLeaving(props.minimap ? props.map : null);
  const [opener, setOpener] = useState<HTMLElement | null>(null);
  const [helpOpener, setHelpOpener] = useState<HTMLElement | null>(null);
  // While the level is a skeleton its button is named as loading, not as a percent.
  useEffect(() => {
    if (!pending) return;
    const button = document.getElementById(`${ZOOM_ID}-level`);
    return button === null ? undefined : holdLevelLoading(button, translate("chr.zoomLoading"));
  }, [pending, translate, props.percent]);
  const view = (command: string, input: unknown = {}) => run({ command, input });
  // Escape gives the keyboard back to the level, which opened the menu.
  const close = (reason?: string) => {
    if (reason === "escape") opener?.focus();
    setOpener(null);
  };
  const closeHelp = (reason?: string) => {
    if (reason === "escape") helpOpener?.focus();
    setHelpOpener(null);
  };
  return (
    <>
      <Nui.ZoomControl
        id={ZOOM_ID}
        variant="card"
        label={translate("chr.controls")}
        className={pending ? `${LEVEL_SWAP} ${LEVEL_PENDING}` : LEVEL_SWAP}
        level={props.percent}
        min={MIN_ZOOM * 100}
        max={MAX_ZOOM * 100}
        help
        helpOpen={helpOpener !== null}
        onHelp={(button) => {
          setOpener(null);
          setHelpOpener(helpOpener !== null ? null : button);
        }}
        open={opener !== null}
        menu={opener === null ? null : (
          <ZoomMenu
            percent={props.percent}
            run={run}
            selected={props.selected === true}
            startView={props.startView === true}
            minimap={props.minimap}
            opener={opener}
            onClose={close}
          />
        )}
        {...(props.minimap || mapShown.leaving ? { minimap: true } : {})}
        minimapToggle={false}
        map={mapShown.shown === null
          ? null
          : (
            <div className="contents" data-minimap-leaving={mapShown.leaving ? "" : undefined}>
              <MinimapSwap pending={pending}>{mapShown.shown}</MinimapSwap>
            </div>
          )}
        onFit={() => view("app.view.fit")}
        onZoomOut={() => view("app.view.zoom_out", { anchor: "center" })}
        onZoomIn={() => view("app.view.zoom_in", { anchor: "center" })}
        onLevel={(_, button) => {
          if (pending) return;
          setHelpOpener(null);
          setOpener(opener !== null ? null : button ?? document.getElementById(`${ZOOM_ID}-level`));
        }}
        onMinimap={(show) => view("app.view.minimap", { visible: show })}
      />
      {props.tooltipHolder === undefined ? null : (
        <IslandTooltips
          holder={props.tooltipHolder}
          side="top"
          blocked={opener !== null || helpOpener !== null}
          levelLabel={translate("chr.zoomAndNavigation")}
        />
      )}
      {helpOpener === null ? null : (
        <PopupMenu
          at={{ x: 0, y: 0 }}
          anchor={helpOpener}
          placement="top-end"
          label={translate("chr.help")}
          glass
          onClose={closeHelp}
          entries={helpEntries(run)}
        />
      )}
    </>
  );
}
