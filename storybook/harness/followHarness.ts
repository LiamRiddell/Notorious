/**
 * @module
 * The plugin parts of a story's board with presence (#153, #184, ADR-0373): the app's own parts,
 * the presence plugin's follower among them, made over the harness's scene and told who is on the
 * board from the board store's peers as the board controller tells them from presence, so a story
 * follows, brings and floats exactly as the app does.
 */
import type { BoardScene } from "@notorious/canvas";
import type { PluginId } from "@notorious/plugins";
import { useBoardStore } from "../../packages/app/src/store/boardStore.ts";
import { eachBoardPart, makeBoardParts } from "../../packages/app/src/plugins/pageComposition.ts";
import type { BoardPart } from "../../packages/app/src/plugins/pagePlugin.ts";
import type { PresenceEntry } from "../../packages/app/src/types.ts";
import { harnessPartHost } from "./pluginPartHost.ts";

/**
 * What the story's parts do with a send: `sent` hears each one.
 */
export interface HarnessPresenceOptions {
  readonly ownSession: string;
  readonly say: (message: string) => void;
  /**
   * Selects blocks as the story's board does, which a presentation does as it starts and ends.
   */
  readonly select?: (ids: readonly string[]) => void;
  /**
   * Runs a page command as a key does, which a presentation's keys do.
   */
  readonly command?: (name: string, input: unknown) => void;
  readonly sent: (parts: ReadonlyMap<PluginId, BoardPart>) => void;
}

/**
 * The parts of a story's board over `scene`, listening for the person's own press and wheel on
 * `element`; and the function that stops them, which the harness calls as it takes the scene down.
 */
export function harnessPresence(
  scene: BoardScene,
  element: HTMLElement,
  options: HarnessPresenceOptions,
): { readonly plugins: ReadonlyMap<PluginId, BoardPart>; readonly stop: () => void } {
  let plugins: ReadonlyMap<PluginId, BoardPart> = new Map();
  plugins = makeBoardParts(harnessPartHost(scene, options.say, {
    session: options.ownSession,
    send: () => options.sent(plugins),
    canvas: () => element,
    ...(options.select === undefined ? {} : { select: options.select }),
    ...(options.command === undefined ? {} : { command: options.command }),
  }));
  eachBoardPart(plugins, (part) => part.drawn?.(element));
  const tell = (peers: readonly PresenceEntry[]) =>
    eachBoardPart(plugins, (part) => part.changed?.(peers));
  tell(useBoardStore.getState().peers);
  const unsubscribe = useBoardStore.subscribe((state, before) => {
    if (state.peers !== before.peers) tell(state.peers);
  });
  return {
    plugins,
    stop: () => {
      unsubscribe();
      eachBoardPart(plugins, (part) => part.close());
    },
  };
}
