/**
 * @module
 * The board a presentation's tests run on: a board part host over frames laid out in a row, each
 * 400 by 300 and 500 apart, which logs the cameras it is cut to and the commands a key runs, and a
 * board port (`PluginPort`) whose presentations part is the one given.
 */
import type { BoardPart, BoardPartHost, Camera, FrameRow, PluginPort } from "@notorious/app/plugin";
import { pluginPortStandIn } from "#plugin-port";
import { slideCamera } from "../src/presentation.ts";

/**
 * The size of the view the tests present on, in pixels.
 */
const VIEW = { width: 1000, height: 800 };

/**
 * A stand-in board for a presentation: its host, its frames (which a test may remove from), the
 * cameras it was cut to, the commands its keys ran, and the camera's x with a frame on show.
 */
export interface PresentBoard {
  readonly host: BoardPartHost;
  readonly frames: FrameRow[];
  readonly cameras: Camera[];
  readonly commands: string[];
  fitted(id: string): number;
}

/**
 * A host over frames `ids`, with what it logged.
 */
export function presentHost(ids: readonly string[]): PresentBoard {
  const frames: FrameRow[] = ids.map((id) => ({
    id,
    name: id,
    depth: 0,
    level: null,
    hidden: false,
  }));
  const rectOf = (id: string) => {
    const at = ids.indexOf(id);
    return at < 0 || !frames.some((row) => row.id === id)
      ? undefined
      : { x: at * 500, y: 0, w: 400, h: 300 };
  };
  const cameras: Camera[] = [];
  const commands: string[] = [];
  let selection: readonly string[] = [];
  const host: BoardPartHost = {
    now: () => 0,
    send: () => {},
    self: () => ({ session: "s1", name: "Sam" }),
    board: () => "01JB8Q00000000000000000BRD",
    blocks: () => [],
    selection: () => selection,
    say: () => {},
    call: () => new Promise<never>(() => {}),
    camera: () => cameras.at(-1) ?? { x: 0, y: 0, zoom: 1 },
    viewport: () => VIEW,
    glide: () => {},
    blockRect: rectOf,
    pointer: () => null,
    menuPoint: () => null,
    toWindow: (at) => at,
    busy: () => false,
    allowsBringing: () => true,
    redrawCursors: () => {},
    command: (command, input) => void commands.push(`${command} ${JSON.stringify(input)}`),
    scene: () => ({
      camera: cameras.at(-1) ?? { x: 0, y: 0, zoom: 1 },
      viewport: VIEW,
      lookup: {
        block: () => undefined,
        connectorPoint: () => undefined,
        connectorEnds: () => undefined,
      },
      visible: () => null,
      blockAt: () => undefined,
      blockName: () => undefined,
    }),
    frames: () => frames,
    frameRect: rectOf,
    setCamera: (camera) => void cameras.push(camera),
    select: (next) => {
      selection = next;
    },
  };
  return {
    host,
    frames,
    cameras,
    commands,
    /**
     * The camera's x when frame `id` is the slide on show.
     */
    fitted: (id: string) => {
      const rect = rectOf(id);
      return rect === undefined ? Number.NaN : slideCamera(rect, VIEW.width, VIEW.height).camera.x;
    },
  };
}

/**
 * A board port whose presentations part is `part`, or none.
 */
export function presentPort(part: BoardPart | undefined): PluginPort {
  return pluginPortStandIn({ part: (plugin) => plugin === "presentations" ? part : undefined });
}
