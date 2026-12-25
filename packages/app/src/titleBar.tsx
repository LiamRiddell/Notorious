/**
 * @module
 * The window's title bar: a strip that holds only what is global (ADR-0462, which supersedes the
 * bar's contents in ADR-0416), the kit's TitleBar (docs/product/ui/titlebar.md) and the window's
 * edges to resize it by while the page draws its own frame. Left to right: the Notorious mark at
 * `chrome-inset`, which is the navigation button (it opens the panel at the left, ADR-0462), then
 * the drag space, Search centered in the strip, and the caption buttons. Nothing about a board is
 * in it: the board's path and menu are the board island inside the canvas (boardIsland.tsx).
 * Before a vault is open the bar is the kit's minimal one, the mark and the caption buttons, as
 * the launcher window in the app screens is.
 *
 * The keyboard order is the mark, the buttons a plugin adds before Search (`items`: the agent
 * chat's), Search, the caption buttons, then the screen (the board island first, then the
 * canvas). The buttons are in the title region F6 visits, so they need no stop of their own. With
 * a vault open the slot is always drawn, empty when no plugin fills it, and a script on the page may
 * put a button in it (`[data-title-items]`).
 *
 * ```mermaid
 * flowchart LR
 *   KIT["Kit TitleBar, path slot holds Search"] -->|"onAction"| READ["titleBarRequest"]
 *   READ -->|"window"| SHELL["The shell: drag, maximize, close"]
 *   READ -->|"toggle-navigation"| PANEL["The navigation panel"]
 *   READ -->|"search"| PALETTE["The Go to search"]
 * ```
 */
import { type CSSProperties, type ReactNode, useEffect, useLayoutEffect, useRef } from "react";
import { SIZE } from "@notorious/ui";
import { Nui } from "@notorious/ui/kit";
import { useWindowFrame, type WindowAction, windowActionFor } from "./windowFrame.ts";
import { useTranslate } from "./language.ts";
import { useTitleBarItems } from "./plugins/pluginWindowLayers.tsx";
import { useWindowDockLaidOut } from "./windowDock.ts";

/**
 * What the title bar asks the app to do.
 */
export interface TitleBarActions {
  /**
   * The mark was pressed: opens or closes the navigation panel (`app.nav.panel.toggle`). Without
   * it the mark opens the main menu through `mainMenu`.
   */
  toggleNavigation?(): void;
  /**
   * The mark was pressed while no navigation panel is drawn: opens the main menu.
   */
  mainMenu?(): void;
  /**
   * The Search button was pressed: opens the Go to search. Without it the bar draws no Search.
   */
  search?(): void;
  /**
   * The close button was pressed: `close` closes the window, once anything that would be lost
   * has been confirmed. Without it the window closes at once.
   */
  requestClose?(close: () => void): void;
}

/**
 * What one report of the title bar asks for.
 */
export type TitleBarRequest =
  | { readonly kind: "window"; readonly action: WindowAction }
  | { readonly kind: "toggle-navigation" | "main-menu" | "search" };

/**
 * What one report of the kit's TitleBar asks for, or null for nothing this app does.
 */
export function titleBarRequest(
  name: string,
  detail: unknown,
): TitleBarRequest | null {
  const action = typeof name === "string" ? windowActionFor(name, detail) : undefined;
  if (action !== undefined) return { kind: "window", action };
  switch (name) {
    case "toggle-navigation":
      return { kind: "toggle-navigation" };
    case "main-menu":
      return { kind: "main-menu" };
    case "search":
      return { kind: "search" };
    default:
      return null;
  }
}

/**
 * The width of a window edge a press resizes from, and how far a corner reaches along the edges:
 * `space-1-5` and `space-2`, as the static title bar draws them (`packages/ui/src/titleBar.ts`).
 */
const EDGE = "var(--space-1-5)";
const CORNER = "var(--space-2)";

/**
 * The window's edges and corners, with the action and cursor of each, as the old title bar
 * drew them (titlebar.md section 4.4).
 */
export const EDGES: readonly { action: WindowAction; cursor: string; style: CSSProperties }[] = [
  {
    action: "resizeTop",
    cursor: "ns-resize",
    style: { top: 0, left: CORNER, right: CORNER, height: EDGE },
  },
  {
    action: "resizeBottom",
    cursor: "ns-resize",
    style: { bottom: 0, left: CORNER, right: CORNER, height: EDGE },
  },
  {
    action: "resizeLeft",
    cursor: "ew-resize",
    style: { left: 0, top: CORNER, bottom: CORNER, width: EDGE },
  },
  {
    action: "resizeRight",
    cursor: "ew-resize",
    style: { right: 0, top: CORNER, bottom: CORNER, width: EDGE },
  },
  {
    action: "resizeTopLeft",
    cursor: "nwse-resize",
    style: { top: 0, left: 0, width: CORNER, height: CORNER },
  },
  {
    action: "resizeTopRight",
    cursor: "nesw-resize",
    style: { top: 0, right: 0, width: CORNER, height: CORNER },
  },
  {
    action: "resizeBottomLeft",
    cursor: "nesw-resize",
    style: { bottom: 0, left: 0, width: CORNER, height: CORNER },
  },
  {
    action: "resizeBottomRight",
    cursor: "nwse-resize",
    style: { bottom: 0, right: 0, width: CORNER, height: CORNER },
  },
];

/**
 * The window's edges, for a frame the page draws: Windows draws none round it.
 */
function ResizeEdges(props: { readonly send: (action: WindowAction) => void }): ReactNode {
  return (
    <div aria-hidden="true">
      {EDGES.map((edge) => (
        <div
          key={edge.action}
          className="fixed z-[var(--z-window-edge)]"
          style={{ ...edge.style, cursor: edge.cursor }}
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            event.preventDefault();
            props.send(edge.action);
          }}
        />
      ))}
    </div>
  );
}

/**
 * Does what one report asks: the window's own actions go to the shell, the rest to the app.
 */
function follow(
  request: TitleBarRequest,
  actions: TitleBarActions,
  send: (action: WindowAction) => void,
): void {
  switch (request.kind) {
    case "window":
      if (request.action === "close" && actions.requestClose !== undefined) {
        return actions.requestClose(() => send("close"));
      }
      return send(request.action);
    case "toggle-navigation":
      return (actions.toggleNavigation ?? actions.mainMenu)?.();
    case "main-menu":
      return actions.mainMenu?.();
    case "search":
      return actions.search?.();
  }
}

/**
 * The id of the navigation panel, which the mark names in `aria-controls`.
 */
export const NAVIGATION_PANEL_ID = "navigation-panel";

/**
 * Search in the middle of the strip: the kit's Search field in the path slot, centered on the
 * window whatever the mark and the caption buttons measure (`TITLE_STRIP_CSS`). Its words and its
 * key come from the kit's own trigger.
 */
function CenteredSearch(props: { readonly onSearch: () => void }): ReactNode {
  const translate = useTranslate();
  return (
    <div className="nui-title-search" data-measure="title-bar-search">
      <Nui.SearchTrigger
        id="titlebar-search"
        variant="ghost"
        placeholder={translate("titleBar.search")}
        data-tip={translate("titleBar.search")}
        kbd="Mod O"
        width="100%"
        onClick={props.onSearch}
      />
    </div>
  );
}

/**
 * The name of the page property that holds how far a docked column's island keeps from the window's
 * top while caption buttons the page draws sit over it (`--window-caption-clear`).
 */
export const CAPTION_CLEAR_PROPERTY = "--window-caption-clear";

/**
 * Sets the page property that tells a docked column's island to clear the floated caption buttons
 * (`--window-caption-clear`, the bar's height) on `root`, and answers the call that takes it away.
 */
export function holdCaptionClear(
  root: { readonly style: Pick<CSSStyleDeclaration, "setProperty" | "removeProperty"> },
): () => void {
  root.style.setProperty(CAPTION_CLEAR_PROPERTY, "var(--topbar-height)");
  return () => void root.style.removeProperty(CAPTION_CLEAR_PROPERTY);
}

/**
 * The name of the page property that holds where the title bar ends, in pixels down from the
 * window's top (`--window-cover-top`). A surface that covers the window, such as a dialog's scrim,
 * starts there (ADR-0690). Unset while no bar is drawn, which reads as the window's top.
 */
export const COVER_TOP_PROPERTY = "--window-cover-top";

/**
 * Sets the page property that says where the title bar ends (`--window-cover-top`) to `bottom`
 * pixels on `root`, and answers the call that takes it away. A `bottom` that is negative or not a
 * finite number sets nothing.
 */
export function holdCoverTop(
  root: { readonly style: Pick<CSSStyleDeclaration, "setProperty" | "removeProperty"> },
  bottom: number,
): () => void {
  if (Number.isFinite(bottom) && bottom >= 0) {
    root.style.setProperty(COVER_TOP_PROPERTY, `${bottom}px`);
  }
  return () => void root.style.removeProperty(COVER_TOP_PROPERTY);
}

/**
 * Keeps the page property that says where the title bar ends equal to where `bar` is drawn to
 * end, and answers the call that stops and takes it away. The end is measured, since what the bar
 * holds can draw it taller than its own height asks for (#4215). It is measured again only when
 * the bar's size changes, never per frame.
 */
export function followBarEnd(
  bar: HTMLElement,
  root: { readonly style: Pick<CSSStyleDeclaration, "setProperty" | "removeProperty"> },
): () => void {
  let bottom = bar.getBoundingClientRect().bottom;
  const release = holdCoverTop(root, bottom);
  if (typeof ResizeObserver === "undefined") return release;
  const observer = new ResizeObserver(() => {
    const now = bar.getBoundingClientRect().bottom;
    if (now === bottom) return;
    bottom = now;
    holdCoverTop(root, bottom);
  });
  observer.observe(bar, { box: "border-box" });
  return () => {
    observer.disconnect();
    release();
  };
}

/**
 * Where the caption buttons are drawn: `bar` in the title bar's own end, `floated` at the window's
 * end above a docked column the bar stops short of, and `none` where the window has its native
 * frame and Windows draws them.
 */
export function captionPlacement(custom: boolean, dockEnd: number): "bar" | "floated" | "none" {
  if (!custom) return "none";
  return dockEnd > 0 && Number.isFinite(dockEnd) ? "floated" : "bar";
}

/**
 * The caption buttons, kept at the window's end over a docked column: the title bar stops at the
 * column's edge, and the buttons the page draws stay where a person looks for them. They tell the
 * page how far they reach down, so the column's island clears them.
 */
export function FloatedCaptions(
  props: {
    readonly frame: { readonly maximized: boolean; readonly inactive: boolean };
    readonly width: number;
    readonly send: (action: WindowAction) => void;
    readonly onAction: (name: string) => void;
  },
): ReactNode {
  useEffect(() => holdCaptionClear(document.documentElement), []);
  return (
    <div
      className="nui-no-drag"
      data-title-captions=""
      style={{
        position: "fixed",
        top: 0,
        insetInlineEnd: 0,
        width: props.width,
        display: "flex",
        justifyContent: "flex-end",
        zIndex: "var(--z-window-edge)",
      }}
    >
      {/* The strip above the column is the window's to drag and to maximize, as the bar is. */}
      <div
        aria-hidden="true"
        data-title-drag=""
        style={{ flex: "1 1 auto", height: "var(--topbar-height)" }}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          event.preventDefault();
          props.send("startDrag");
        }}
        onDoubleClick={() => props.send("toggleMaximize")}
      />
      <Nui.CaptionButtons
        platform="windows"
        glyphs="system"
        maximized={props.frame.maximized}
        inactive={props.frame.inactive}
        onAction={props.onAction}
      />
    </div>
  );
}

/**
 * The bar's own style: its height as the property the kit reads, and, beside a docked column
 * `dockEnd` wide, an end margin that stops the bar at the column's edge. A width that is not a
 * positive number leaves the bar the window's full width.
 */
export function titleBarStyle(
  height: number,
  dockEnd: number,
): CSSProperties & { readonly "--topbar-height": string } {
  return {
    "--topbar-height": `${height}px`,
    ...(dockEnd > 0 && Number.isFinite(dockEnd) ? { marginInlineEnd: dockEnd } : {}),
  };
}

/**
 * The title bar.
 */
export function AppTitleBar(
  props: {
    /**
     * Whether a vault is open: before one is, the bar holds no Search and the mark is a picture.
     */
    readonly vault: boolean;
    readonly actions: TitleBarActions;
    /**
     * Whether the navigation panel is open: `aria-expanded` on the mark.
     */
    readonly navigationOpen?: boolean;
    /**
     * An update is ready: the dot on the mark.
     */
    readonly updateReady?: boolean;
    /**
     * What is drawn before Search in place of the composed plugins' buttons (`useTitleBarItems`),
     * for a story or a test; undefined takes the plugins', and with none no slot is drawn.
     */
    readonly items?: ReactNode;
  },
): ReactNode {
  const { frame, send } = useWindowFrame();
  const translate = useTranslate();
  const { actions } = props;
  const bar = useRef<HTMLDivElement>(null);
  // Before the first paint, so a dialog open from the start is never drawn over the bar.
  useLayoutEffect(
    () => bar.current === null ? undefined : followBarEnd(bar.current, document.documentElement),
    [],
  );
  // The frame Windows keeps above the page is part of the bar's height. The height is the app's
  // own token (40, ADR-0462): the kit's built-in table still says 52.
  const height = SIZE["topbar-height"] - frame.frameTop;
  // A docked column stands the window's full height at the window's end, so the bar stops at its
  // edge (#3704): Search centers in what is left, and the caption buttons the page draws stay at
  // the window's end over the column.
  const dockEnd = useWindowDockLaidOut();
  const placement = captionPlacement(frame.custom, dockEnd);
  const floated = placement === "floated";
  const style = titleBarStyle(height, dockEnd);
  const search = props.vault && actions.search !== undefined
    ? <CenteredSearch onSearch={() => actions.search?.()} />
    : undefined;
  const shown = useTitleBarItems();
  const items = props.items ?? shown;
  // With a vault open the slot before Search is always drawn, empty when nothing fills it, so a
  // script on the page (not only a plugin's component) has a place in the bar to put a button.
  const path = props.vault
    ? (
      <>
        <div className="nui-title-items nui-no-drag" data-title-items="">{items}</div>
        {search}
      </>
    )
    : search;
  return (
    <div
      ref={bar}
      className="nui-titlebar"
      data-titlebar=""
      data-region="title"
      style={style}
    >
      <Nui.TitleBar
        id="titlebar"
        // Before a vault opens the bar is the launcher's: the mark and the caption buttons.
        variant={props.vault ? "full" : "minimal"}
        nav="none"
        home={false}
        search={false}
        mark
        menu={props.vault}
        menuRole="navigation"
        menuLabel={translate("titleBar.navigation")}
        navigationOpen={props.navigationOpen === true}
        navigationId={NAVIGATION_PANEL_ID}
        path={path}
        updateReady={props.updateReady === true}
        captions={placement === "bar" ? "web" : "none"}
        glyphs="system"
        dragMode="binding"
        maximized={frame.maximized}
        inactive={frame.inactive}
        label="Notorious"
        onAction={(name, detail) => {
          const request = titleBarRequest(name, detail);
          if (request !== null) follow(request, actions, send);
        }}
      />
      {floated
        ? (
          <FloatedCaptions
            frame={frame}
            width={dockEnd}
            send={send}
            onAction={(name) => {
              const request = titleBarRequest(name, undefined);
              if (request !== null) follow(request, actions, send);
            }}
          />
        )
        : null}
      {frame.custom && !frame.maximized ? <ResizeEdges send={send} /> : null}
    </div>
  );
}
