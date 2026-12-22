/**
 * @module
 * What the composed plugin packages draw over the whole window (agent chat step 2): their window
 * layers above every screen with a vault, and their buttons in the title bar before Search, each
 * only while its plugin is on. Every layer and every button sits in a region boundary of its own
 * (ADR-0324), outside the screen's, so a part that throws is replaced alone by a calm card with
 * Try again and the screen and the title bar keep working, and a layer is not drawn again when the
 * screen under it changes. A layer reserves the end strip through its own port, which is released
 * when the layer unmounts, so a layer that threw leaves no strip behind.
 *
 * ```mermaid
 * flowchart TB
 *   APP["App"] --> SCREEN["RegionBoundary screen"]
 *   APP --> LAYERS["PluginWindowLayers"]
 *   LAYERS --> HOST["RegionBoundary plugin.name"]
 *   HOST --> BODY["LayerBody: frame, dock port"]
 *   BODY -->|"unmount"| RELEASE["port.release()"]
 *   APP --> TITLE["AppTitleBar"] --> ITEMS["useTitleBarItems: RegionBoundary each"]
 * ```
 */
import { type ComponentType, type ReactNode, useEffect, useMemo, useRef } from "react";
import { focusHeirOf, useKeepFocus } from "../focusKeeper.ts";
import { RegionBoundary } from "../regionBoundary.tsx";
import { type ScreenFrame, useScreenFrame, useScreenFrameStore } from "../screenFrame.ts";
import { useWindowDockRoom, windowDockPort } from "../windowDock.ts";
import { useShownPlugins } from "./pageComposition.ts";
import { MAX_TITLE_BAR_ITEMS } from "./windowParts.ts";
import type { WindowLayerProps } from "./pagePlugin.ts";

/**
 * One layer to draw: a name unique in the window, the plugin it belongs to and the layer.
 */
export interface WindowLayerEntry {
  readonly key: string;
  readonly plugin: string;
  readonly Layer: ComponentType<WindowLayerProps>;
}

/**
 * The layers that have been drawn in this window, so a layer drawn again (Try again swapped its
 * card for it) is told from one drawn for the first time.
 */
const DRAWN = new Set<string>();

/**
 * A layer inside its boundary: it holds the layer's port and gives the reservation back when it
 * unmounts, which is also what happens when the boundary swaps a layer that threw for its card.
 */
function LayerBody(
  props: {
    readonly name: string;
    readonly Layer: ComponentType<WindowLayerProps>;
    readonly frame: ScreenFrame | null;
    readonly room: number;
  },
): ReactNode {
  const { name, Layer, frame, room } = props;
  const dock = useMemo(() => windowDockPort(name), [name]);
  useEffect(() => dock.release, [dock]);
  // A host with no box of its own, so the layer lays out as if it were not there; it only lets
  // the window see whether the layer holds the keyboard as it goes.
  const host = useRef<HTMLDivElement>(null);
  useKeepFocus(host);
  // Drawn again after its card: Try again, which the person pressed, was on the card that is gone,
  // so the keyboard, which would be on the page's body, goes to the board.
  useEffect(() => {
    const again = DRAWN.has(name);
    DRAWN.add(name);
    const page = host.current?.ownerDocument;
    if (again && page !== undefined && page.activeElement === page.body) {
      focusHeirOf(page)?.focus({ preventScroll: true });
    }
  }, [name]);
  return (
    <div ref={host} style={{ display: "contents" }} data-window-layer-host="">
      <Layer frame={frame} dock={dock} room={room} />
    </div>
  );
}

/**
 * A title bar button inside its boundary, with the same care for the keyboard as a layer has.
 */
function ItemBody(props: { readonly Item: ComponentType<Record<string, never>> }): ReactNode {
  const host = useRef<HTMLSpanElement>(null);
  useKeepFocus(host, ["title", "board"]);
  return (
    <span ref={host} style={{ display: "contents" }}>
      <props.Item />
    </span>
  );
}

/**
 * The layers of `entries`, in order, each in a region boundary of its own, given `frame`. Nothing
 * for no entries, so a window with no layer draws no element for them.
 */
export function WindowLayersView(
  props: {
    readonly entries: readonly WindowLayerEntry[];
    readonly frame: ScreenFrame | null;
    readonly room: number;
  },
): ReactNode {
  if (props.entries.length === 0) return null;
  return props.entries.map((entry) => (
    <RegionBoundary key={entry.key} region={entry.key}>
      <LayerBody name={entry.key} Layer={entry.Layer} frame={props.frame} room={props.room} />
    </RegionBoundary>
  ));
}

/**
 * Every shown plugin's window layers, in the order the plugins were composed, over every screen
 * with a vault.
 */
export function PluginWindowLayers(): ReactNode {
  const plugins = useShownPlugins();
  const frame = useScreenFrame();
  const room = useWindowDockRoom();
  const entries = plugins.flatMap((plugin) =>
    (plugin.windowLayers ?? []).map((Layer, at): WindowLayerEntry => ({
      key: `plugin.${plugin.plugin}.window.${at}`,
      plugin: plugin.plugin,
      Layer,
    }))
  );
  // Boards measure and publish their frame only while a layer is drawn.
  const drawn = entries.length > 0;
  useEffect(() => {
    useScreenFrameStore.getState().want(drawn);
    return () => useScreenFrameStore.getState().want(false);
  }, [drawn]);
  return <WindowLayersView entries={entries} frame={frame} room={room} />;
}

/**
 * The buttons of `items`, each in a region boundary of its own, or undefined for none, so the
 * title bar draws no slot while no plugin has a button there.
 */
export function titleBarItemsView(
  items: readonly {
    readonly key: string;
    readonly plugin: string;
    readonly Item: ComponentType<Record<string, never>>;
  }[],
): ReactNode | undefined {
  if (items.length === 0) return undefined;
  return (
    <>
      {items.slice(0, MAX_TITLE_BAR_ITEMS).map((item) => (
        <RegionBoundary key={item.key} region={item.key}>
          <ItemBody Item={item.Item} />
        </RegionBoundary>
      ))}
    </>
  );
}

/**
 * What the shown plugins draw in the title bar before Search, or undefined while none draws
 * anything there.
 */
export function useTitleBarItems(): ReactNode | undefined {
  const plugins = useShownPlugins();
  return titleBarItemsView(
    plugins.flatMap((plugin) =>
      (plugin.titleBarItems ?? []).map((Item, at) => ({
        key: `plugin.${plugin.plugin}.titlebar.${at}`,
        plugin: plugin.plugin,
        Item,
      }))
    ),
  );
}
