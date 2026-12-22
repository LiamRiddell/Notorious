/**
 * @module
 * The views the composed plugin packages draw on and over the board (ADR-0364), each only while
 * its plugin is on: the board views, such as the timers plugin's card, where the board's own
 * floating chrome is; the board layers, such as the comments plugin's pins, on the board's surface
 * over the cards and under the toolbar; the docked panels where the board's own panels are; and
 * what sits beside the people on the board; and, while the board is presented, what is drawn in
 * place of the chrome (the presentations plugin's layer, ADR-0396). Each sits in a region boundary of its own
 * (ADR-0324), so a plugin's view that throws is replaced alone by a calm card with Try again, and
 * the board and every other view keep working.
 */
import type { ReactNode } from "react";
import { RegionBoundary } from "../regionBoundary.tsx";
import { useShownPlugins } from "./pageComposition.ts";
import type {
  BoardPanelProps,
  BoardViewProps,
  PresenceViewProps,
  PresentingViewProps,
} from "./pagePlugin.ts";

/**
 * Every shown plugin's board views, in the order the plugins were composed.
 */
export function PluginBoardViews(props: BoardViewProps): ReactNode {
  const plugins = useShownPlugins();
  return plugins.flatMap((plugin) =>
    (plugin.boardViews ?? []).map((View, at) => (
      <RegionBoundary key={`${plugin.plugin}.${at}`} region={`plugin.${plugin.plugin}`}>
        <View insets={props.insets} surface={props.surface} run={props.run} />
      </RegionBoundary>
    ))
  );
}

/**
 * Every shown plugin's dialogs over the board, in the order the plugins were composed, each in a
 * region boundary of its own (ADR-0380).
 */
export function PluginBoardDialogs(): ReactNode {
  const plugins = useShownPlugins();
  return plugins.flatMap((plugin) =>
    (plugin.boardDialogs ?? []).map((Dialog, at) => (
      <RegionBoundary key={`${plugin.plugin}.dialog.${at}`} region={`plugin.${plugin.plugin}`}>
        <Dialog />
      </RegionBoundary>
    ))
  );
}

/**
 * Every shown plugin's layers on the board's surface, in the order the plugins were composed.
 */
export function PluginBoardLayers(): ReactNode {
  const plugins = useShownPlugins();
  return plugins.flatMap((plugin) =>
    (plugin.boardLayers ?? []).map((Layer, at) => (
      <RegionBoundary key={`${plugin.plugin}.layer.${at}`} region={`plugin.${plugin.plugin}`}>
        <Layer />
      </RegionBoundary>
    ))
  );
}

/**
 * Every shown plugin's docked panels, in the order the plugins were composed.
 */
export function PluginBoardPanels(props: BoardPanelProps): ReactNode {
  const plugins = useShownPlugins();
  return plugins.flatMap((plugin) =>
    (plugin.boardPanels ?? []).map((Panel, at) => (
      <RegionBoundary key={`${plugin.plugin}.panel.${at}`} region={`plugin.${plugin.plugin}`}>
        <Panel
          insets={props.insets}
          surface={props.surface}
          run={props.run}
          layerOf={props.layerOf}
          frames={props.frames}
          framesRevision={props.framesRevision}
        />
      </RegionBoundary>
    ))
  );
}

/**
 * What the shown plugins draw beside the people on the board, or undefined while none draws
 * anything there, so the people's card is drawn only when it holds something.
 */
export function usePresenceTrailing(props: PresenceViewProps): ReactNode | undefined {
  const plugins = useShownPlugins();
  const views = plugins.flatMap((plugin) =>
    (plugin.presenceTrailing ?? []).map((View, at) => (
      <RegionBoundary key={`${plugin.plugin}.presence.${at}`} region={`plugin.${plugin.plugin}`}>
        <View run={props.run} />
      </RegionBoundary>
    ))
  );
  return views.length === 0 ? undefined : <>{views}</>;
}

/**
 * Every shown plugin's views drawn in place of the board's chrome while the board is presented,
 * in the order the plugins were composed (ADR-0396).
 */
export function PluginPresentingViews(props: PresentingViewProps): ReactNode {
  const plugins = useShownPlugins();
  return plugins.flatMap((plugin) =>
    (plugin.presentingViews ?? []).map((View, at) => (
      <RegionBoundary key={`${plugin.plugin}.presenting.${at}`} region={`plugin.${plugin.plugin}`}>
        <View
          run={props.run}
          {...(props.linkedAt === undefined ? {} : { linkedAt: props.linkedAt })}
        />
      </RegionBoundary>
    ))
  );
}
