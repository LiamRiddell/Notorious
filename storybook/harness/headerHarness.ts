/**
 * @module
 * The block header's keys in a story (design specification §3.4): F2 renames a header kind's
 * title and Tab on the board's stop reaches the header's buttons, through the app's own
 * `headerKeys` over the story's scene, so a play drives them as a person's keyboard does. The
 * port and the board's stop share the one `HeaderKeys` a scene has.
 */
import type { BoardScene } from "@notorious/canvas";
import type { KeyPress } from "../../packages/app/src/keyboard/keyPress.ts";
import type { BoardPort } from "../../packages/app/src/pageCommands/pageCommandTypes.ts";
import type { EditController } from "../../packages/app/src/editing/editController/editController.ts";
import {
  enterRequest,
  renameRefused,
  renameRequest,
} from "../../packages/app/src/editing/entryRequests.ts";
import { type HeaderKeys, headerKeys } from "../../packages/app/src/headerKeys.ts";
import { type CanvasInsets, fitRoom } from "../../packages/app/src/canvasInsets.ts";
import type { ReaderSource } from "../../packages/app/src/boardReader.tsx";

/**
 * The header keys made for each story scene, so the port and the board's mirror read one.
 */
const KEYS = new WeakMap<BoardScene, HeaderKeys>();

/**
 * The story's parts a header's keys run through.
 */
export interface HeaderHarnessParts {
  readonly command?: ((name: string, input: unknown) => void) | undefined;
  readonly openMenu: () => void;
}

/**
 * The port's F2 and header key over `scene`: F2 opens a header kind's title with its name
 * selected, else what Enter opens, and the header's keys are the app's own.
 */
export function harnessHeader(
  scene: BoardScene,
  edits: EditController,
  parts: HeaderHarnessParts,
): Pick<BoardPort, "rename" | "headerKey"> {
  const keys = headerKeys(() => scene, {
    command: (name, input) => parts.command?.(name, input),
    menu: parts.openMenu,
  });
  KEYS.set(scene, keys);
  return {
    rename: (id: string) =>
      renameRefused(scene.block(id)) ? false : edits.enter(
        { item: "block", id },
        renameRequest(scene.block(id)) ?? enterRequest(scene.block(id)),
      ),
    headerKey: (press: KeyPress, target: EventTarget | null) => keys.key(press, target),
  };
}

/**
 * A header with no buttons, read before the story's port is made.
 */
const NO_HEADER: NonNullable<ReaderSource["header"]> = {
  buttons: () => [],
  press: () => {},
  focused: () => {},
};

/**
 * The reader source made for each story scene, so the board's stop is not handed a new one each
 * time it draws.
 */
const READERS = new WeakMap<BoardScene, ReaderSource>();

/**
 * What the board's stop reads of `scene`: its blocks, its selected lines and, once the port is
 * made, its header's buttons; null with no scene.
 */
export function readerOf(scene: BoardScene | null): ReaderSource | null {
  if (scene === null) return null;
  const known = READERS.get(scene);
  if (known !== undefined) return known;
  const made: ReaderSource = {
    drawnBlocks: () => scene.drawnBlocks(),
    get connectorSelection() {
      return scene.connectorSelection;
    },
    get header() {
      return KEYS.get(scene) ?? NO_HEADER;
    },
  };
  READERS.set(scene, made);
  return made;
}

/**
 * The room a fit frames content in on the story's board: the canvas less the chrome parts over it
 * (#1705), or the whole canvas when the story registers none.
 */
export function harnessRoom(
  scene: BoardScene,
  insets: CanvasInsets | undefined,
): ReturnType<typeof fitRoom> | undefined {
  return insets === undefined ? undefined : fitRoom(scene, insets);
}
