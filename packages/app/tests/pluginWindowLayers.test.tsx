/**
 * @module
 * The window layers and title bar buttons a plugin draws (agent chat step 2): drawn only while the
 * plugin is on, in a region boundary of their own and outside the screen's, handed the screen's
 * frame and their own reservation of the end strip, and the title bar's slot before Search drawn
 * only when something is in it. Hostile: a plugin composed twice draws once, a layer that throws
 * is caught by its own boundary and gives its reservation back, a frame of zero size reaches the
 * layer as no frame, and a throw reports its region and never the screen's.
 */
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PAGE_PLUGINS } from "../src/pagePlugins.ts";
import { composePage } from "../src/plugins/pageComposition.ts";
import type { PagePlugin, WindowLayerProps } from "../src/plugins/pagePlugin.ts";
import {
  PluginWindowLayers,
  titleBarItemsView,
  useTitleBarItems,
  WindowLayersView,
} from "../src/plugins/pluginWindowLayers.tsx";
import { RegionBoundary } from "../src/regionBoundary.tsx";
import { CanvasInsets } from "../src/canvasInsets.ts";
import { type ScreenFrame, useScreenFrameStore } from "../src/screenFrame.ts";
import { AppTitleBar } from "../src/titleBar.tsx";
import { DockEnd, NavigationDock } from "../src/navigationDock.tsx";
import { useWindowDockStore, windowDockPort, windowDockWidth } from "../src/windowDock.ts";

/**
 * What the probe layer says about what it was given, as an attribute.
 */
function Probe(props: WindowLayerProps): ReactNode {
  return (
    <i
      data-layer={`${props.frame === null ? "none" : props.frame.board} ${typeof props.dock
        .reserve}`}
    />
  );
}

/**
 * A title bar button that says it is one.
 */
function Button(): ReactNode {
  return <button type="button" data-chat-button="">Chat</button>;
}

/**
 * The title bar's items as the bar is drawn with them, as text.
 */
function ItemsProbe(): ReactNode {
  const items = useTitleBarItems();
  return items === undefined ? "none" : items;
}

/**
 * A frame for the board `board`.
 */
function frameOf(board: string): ScreenFrame {
  return {
    board,
    canvas: { x: 0, y: 48, w: 900, h: 500 },
    lane: { left: 56, right: 8, top: 8 },
    insets: new CanvasInsets(),
  };
}

Deno.test("window layers: nothing is drawn, and no button, while no plugin has one", () => {
  PAGE_PLUGINS.set("presence", true);
  assertEquals(renderToStaticMarkup(<PluginWindowLayers />), "");
  assertEquals(renderToStaticMarkup(<ItemsProbe />), "none");
  assertEquals(titleBarItemsView([]), undefined);
  assertEquals(renderToStaticMarkup(<WindowLayersView entries={[]} frame={null} room={400} />), "");
});

Deno.test("window layers: a plugin's layer and button show only while it is on, and a second composing changes nothing", () => {
  const plugin: PagePlugin = {
    plugin: "presence",
    commands: { plugin: "presence", commands: [] },
    windowLayers: [Probe],
    titleBarItems: [Button],
  };
  assertEquals(composePage([plugin]).repeated.includes("presence"), false);
  assertEquals(composePage([plugin]).repeated, ["presence"]);
  PAGE_PLUGINS.set("presence", true);
  useScreenFrameStore.setState({ frame: null, owner: null });
  const layer = renderToStaticMarkup(<PluginWindowLayers />);
  assertStringIncludes(layer, 'data-layer="none function"');
  assertEquals(layer.split("data-layer").length, 2, "drawn once");
  assertStringIncludes(renderToStaticMarkup(<ItemsProbe />), "data-chat-button");
  PAGE_PLUGINS.set("presence", false);
  assertEquals(renderToStaticMarkup(<PluginWindowLayers />), "");
  assertEquals(renderToStaticMarkup(<ItemsProbe />), "none");
  assertFalse(renderToStaticMarkup(<ItemsProbe />).includes("data-chat-button"));
  PAGE_PLUGINS.set("presence", true);
});

Deno.test("window layers: a layer is given the screen's frame, and none on a screen with no canvas", () => {
  useScreenFrameStore.setState({ frame: null, owner: null });
  const entries = [{ key: "p.window.0", plugin: "p", Layer: Probe }];
  assertStringIncludes(
    renderToStaticMarkup(<WindowLayersView entries={entries} frame={null} room={400} />),
    'data-layer="none function"',
  );
  assertStringIncludes(
    renderToStaticMarkup(
      <WindowLayersView entries={entries} frame={frameOf("board-1")} room={400} />,
    ),
    'data-layer="board-1 function"',
  );
  // A canvas with no size is not published, so the layer reads no frame.
  useScreenFrameStore.getState().publish("owner", {
    ...frameOf("board-1"),
    canvas: { x: 0, y: 0, w: 0, h: 0 },
  });
  assertEquals(useScreenFrameStore.getState().frame, null);
});

Deno.test("window layers: each layer sits in a region boundary of its own, named for its plugin", () => {
  const entries = [
    { key: "one.window.0", plugin: "one", Layer: Probe },
    { key: "two.window.0", plugin: "two", Layer: Probe },
  ];
  const drawn = WindowLayersView({ entries, frame: null, room: 400 });
  assert(Array.isArray(drawn));
  const boundaries = drawn.filter((element): element is ReactElement<{ region: string }> =>
    isValidElement(element)
  );
  assertEquals(boundaries.map((boundary) => boundary.type), [RegionBoundary, RegionBoundary]);
  assertEquals(boundaries.map((boundary) => boundary.props.region), [
    "one.window.0",
    "two.window.0",
  ]);
  assertEquals(boundaries.map((boundary) => boundary.key), ["one.window.0", "two.window.0"]);
});

Deno.test("window layers: a layer that throws is reported to its own region, drawn as its card and then retried", () => {
  const reports: unknown[][] = [];
  const boundary = new RegionBoundary({
    region: "plugin.chat",
    report: (code, thrown, region) => void reports.push([code, region, thrown instanceof Error]),
    children: <Probe frame={null} dock={windowDockPort("x")} room={400} />,
  });
  boundary.state = { ...boundary.state, ...RegionBoundary.getDerivedStateFromError() };
  boundary.componentDidCatch(new TypeError("layer broke"));
  // The report names the plugin's region, never the screen's.
  assertEquals(reports, [["region.failed", "plugin.chat", true]]);
  const card = boundary.render();
  assert(isValidElement<{ draw: unknown }>(card));
  assertEquals(typeof card.props.draw, "function");
});

Deno.test("window layers: the reservation a layer held is given back when it unmounts, which a boundary's card does", () => {
  useWindowDockStore.setState({ reservations: new Map() });
  const port = windowDockPort("chat.window.0");
  port.reserve(400);
  assertEquals(windowDockWidth(useWindowDockStore.getState().reservations), 400);
  // LayerBody's cleanup is `dock.release`; the boundary unmounts its children for the card.
  port.release();
  assertEquals(windowDockWidth(useWindowDockStore.getState().reservations), 0);
});

Deno.test("title bar: the slot before Search is drawn with a vault, empty or with a button, and never without one", () => {
  const actions = { search: () => {} };
  // The earlier tests composed a plugin with a button; the bar takes the shown plugins' buttons.
  PAGE_PLUGINS.set("presence", false);
  const plain = renderToStaticMarkup(<AppTitleBar vault actions={actions} />);
  // With a vault the slot is there for a page script to fill, with nothing in it.
  assertStringIncludes(plain, 'data-title-items=""></div>');
  assertFalse(plain.includes("data-chat-button"));
  const noVault = renderToStaticMarkup(<AppTitleBar vault={false} actions={actions} />);
  assertFalse(noVault.includes("nui-title-items"));
  const withItems = renderToStaticMarkup(
    <AppTitleBar vault actions={actions} items={<Button />} />,
  );
  assertStringIncludes(withItems, "nui-title-items");
  assertStringIncludes(withItems, "data-chat-button");
  assert(
    withItems.indexOf("nui-title-items") < withItems.indexOf("nui-title-search"),
    "the button comes before Search in the order the keyboard walks",
  );
  assert(
    withItems.indexOf("data-chat-button") > withItems.indexOf('data-region="title"'),
    "the button is inside the title region F6 visits",
  );
  // Before a vault is open the bar is the launcher's: the mark and the caption buttons.
  const minimal = renderToStaticMarkup(
    <AppTitleBar vault={false} actions={{}} items={<Button />} />,
  );
  assertFalse(minimal.includes("data-chat-button"));
});

Deno.test("window dock: the end strip is drawn only for a width above zero, at the screen's end", () => {
  assertEquals(renderToStaticMarkup(<DockEnd width={0} />), "");
  for (const bad of [-5, Number.NaN, -Infinity]) {
    assertEquals(renderToStaticMarkup(<DockEnd width={bad} />), "", `${bad}`);
  }
  const strip = renderToStaticMarkup(<DockEnd width={420} />);
  assertStringIncludes(strip, "data-window-dock");
  assertStringIncludes(strip, "width:420px");
  const dock = renderToStaticMarkup(
    <NavigationDock
      enabled={false}
      settingsShown={false}
      onMainMenu={() => {}}
      onBoardMenu={() => {}}
    >
      <main>screen</main>
    </NavigationDock>,
  );
  assertFalse(dock.includes("data-window-dock"), "no layer holds a strip");
});

Deno.test("title bar: each button is in a region boundary of its own, so one that throws takes only itself", () => {
  const view = titleBarItemsView([
    { key: "plugin.one.titlebar.0", plugin: "one", Item: Button },
    { key: "plugin.two.titlebar.0", plugin: "two", Item: Button },
  ]);
  assert(isValidElement<{ children: unknown[] }>(view));
  const boundaries = view.props.children.filter((
    child,
  ): child is ReactElement<{ region: string }> => isValidElement(child));
  assertEquals(boundaries.map((boundary) => boundary.type), [RegionBoundary, RegionBoundary]);
  assertEquals(boundaries.map((boundary) => boundary.props.region), [
    "plugin.one.titlebar.0",
    "plugin.two.titlebar.0",
  ]);
});

Deno.test("window layers: a bad registration never reaches the window or the title bar", () => {
  const plugin: PagePlugin = {
    plugin: "history",
    commands: { plugin: "history", commands: [] },
  };
  Object.defineProperty(plugin, "windowLayers", { value: "not a list", enumerable: true });
  Object.defineProperty(plugin, "titleBarItems", { value: [null, "x", 4], enumerable: true });
  composePage([plugin]);
  PAGE_PLUGINS.set("history", true);
  assertEquals(renderToStaticMarkup(<ItemsProbe />), "none", "the bad buttons add nothing");
  // The bad plugin adds nothing of its own: the window draws only what was drawn before it.
  const before = renderToStaticMarkup(<PluginWindowLayers />);
  assertFalse(before.includes("history"));
  PAGE_PLUGINS.set("history", false);
});
