/**
 * @module
 * The places a plugin package draws on the board besides its board views (ADR-0364): its layers
 * on the board's surface, its docked panels and what it draws beside the people on the board, each
 * only while its plugin is on, each in a region boundary of its own. With no plugin drawing beside
 * the people there is nothing there, so their card is drawn only when it holds something. Hostile:
 * a plugin composed twice draws once.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { composePage } from "../src/plugins/pageComposition.ts";
import {
  PluginBoardLayers,
  PluginBoardPanels,
  usePresenceTrailing,
} from "../src/plugins/pluginBoardViews.tsx";
import { PAGE_PLUGINS } from "../src/pagePlugins.ts";
import type { PresenceViewProps } from "../src/plugins/pagePlugin.ts";

/**
 * What `usePresenceTrailing` gives the people's card, drawn as text: "none" for nothing.
 */
function Trailing(props: PresenceViewProps): ReactNode {
  const trailing = usePresenceTrailing(props);
  return trailing === undefined ? "none" : trailing;
}

const SURFACE = { current: null };
const RUN = () => {};
const FRAMES = {
  frames: () => [{ id: "f1", name: "Plan", depth: 0, level: null, hidden: false }],
};

Deno.test("plugin slots: nothing is drawn beside the people while no plugin draws there", () => {
  assertEquals(renderToStaticMarkup(<Trailing run={RUN} />), "none");
});

Deno.test("plugin slots: a plugin's layer, panel and presence view show only while it is on", () => {
  composePage([{
    plugin: "presence",
    commands: { plugin: "presence", commands: [] },
    boardLayers: [() => <i data-probe="layer" />],
    // A docked panel is handed the board's frames and their revision (ADR-0399).
    boardPanels: [(props) => (
      <i
        data-probe={`panel ${props.insets === null}`}
        data-frames={`${props.frames?.frames().length} ${props.framesRevision}`}
      />
    )],
    presenceTrailing: [() => <i data-probe="beside" />],
  }]);
  PAGE_PLUGINS.set("presence", true);
  assertStringIncludes(renderToStaticMarkup(<PluginBoardLayers />), 'data-probe="layer"');
  assertStringIncludes(
    renderToStaticMarkup(
      <PluginBoardPanels
        insets={null}
        surface={SURFACE}
        run={RUN}
        layerOf={() => ""}
        frames={FRAMES}
        framesRevision={3}
      />,
    ),
    'data-probe="panel true" data-frames="1 3"',
  );
  assertStringIncludes(renderToStaticMarkup(<Trailing run={RUN} />), 'data-probe="beside"');
  PAGE_PLUGINS.set("presence", false);
  assertEquals(renderToStaticMarkup(<PluginBoardLayers />), "");
  assertEquals(
    renderToStaticMarkup(
      <PluginBoardPanels
        insets={null}
        surface={SURFACE}
        run={RUN}
        layerOf={() => ""}
        frames={FRAMES}
        framesRevision={3}
      />,
    ),
    "",
  );
  assertEquals(renderToStaticMarkup(<Trailing run={RUN} />), "none");
  PAGE_PLUGINS.set("presence", true);
});

Deno.test("plugin slots: two plugins' layers draw in the order they were composed", () => {
  composePage([{
    plugin: "history",
    commands: { plugin: "history", commands: [] },
    boardLayers: [() => <i data-probe="history layer" />],
  }]);
  PAGE_PLUGINS.set("history", true);
  PAGE_PLUGINS.set("presence", true);
  const drawn = renderToStaticMarkup(<PluginBoardLayers />);
  const presence = drawn.indexOf('data-probe="layer"');
  const history = drawn.indexOf('data-probe="history layer"');
  assert(presence >= 0 && history > presence, drawn);
  // A plugin composed again is refused, and draws its layer once.
  const again = composePage([{ plugin: "history", commands: { plugin: "history", commands: [] } }]);
  assertEquals(again.repeated, ["history"]);
  assertEquals(renderToStaticMarkup(<PluginBoardLayers />).split("history layer").length, 2);
});
