/**
 * @module
 * How the pointer touches the names above the blocks (design specification 3.3). The name layer
 * takes no pointer input, so the scene tells it: this follows the pointer's moves and presses and
 * says which name pill is under it, which header button, and whether the press is down. The pill
 * under the pointer takes the `accent` ground, a pressed one `accent-pressed`; a header button the
 * same, its glyph scaled to `scale-pressed`. The whole of a name cut short with an ellipsis is
 * said by the one tooltip while the pointer is over it (#115, #1698): the canvas carries the words
 * (`data-tip`) and where the pointer is (`data-tip-x`, `data-tip-y`), never a native `title`.
 *
 * ```mermaid
 * flowchart LR
 *   MOVE["Pointer move"] -->|"move(point)"| TOUCH["nameTouch"]
 *   DOWN["Pointer down"] -->|"press(point)"| TOUCH
 *   UP["Pointer up or cancel"] -->|"release()"| TOUCH
 *   TOUCH -->|"touchTitle, touchAction"| LAYER["Name label layer"]
 * ```
 */
import { boardToScreen, type Camera, type Point, screenToBoard } from "./camera.ts";
import type { TitleTouch } from "./headerPillLook.ts";

/**
 * What the touch reads of the name layer, and tells it.
 */
export interface TouchedNames {
  /**
   * The block whose name pill holds board point `point` at `zoom`, or undefined.
   */
  titleAt(point: Point, zoom: number): string | undefined;
  /**
   * The block whose name band holds the point, for the tooltip of a name cut short.
   */
  nameAt(point: Point, zoom: number): string | undefined;
  cutName(id: string): string | null;
  /**
   * The header button shown under the point.
   */
  actionAt(
    point: Point,
    zoom: number,
  ): { readonly id: string; readonly action: { readonly id: string } } | undefined;
  touchTitle(id: string | null, touch?: TitleTouch): void;
  touchAction(id: string | null, action: string | null, pressed?: boolean): void;
}

/**
 * The pointer's touch on the names, as the scene feeds it.
 */
export interface NameTouch {
  /**
   * The pointer moved to board point `point`, or left the board (null). While a press is down the
   * touch stays where the press began.
   */
  move(point: Point | null): void;
  /**
   * A press began at board point `point`.
   */
  press(point: Point): void;
  /**
   * The press ended or was canceled; the next move says what the pointer is over.
   */
  release(): void;
}

/**
 * What the canvas gives the one tooltip: the whole of a cut name and where the pointer is, or
 * nothing.
 */
function tellTip(
  canvas: TipCanvas,
  tip: string,
  where: Point | null,
): void {
  if (tip === "" || where === null) {
    for (const name of TIP_ATTRIBUTES) canvas.removeAttribute(name);
    return;
  }
  canvas.setAttribute("data-tip", tip);
  canvas.setAttribute("data-tip-x", String(Math.round(where.x)));
  canvas.setAttribute("data-tip-y", String(Math.round(where.y)));
}

/**
 * The attributes the canvas gives the tooltip.
 */
const TIP_ATTRIBUTES: readonly string[] = ["data-tip", "data-tip-x", "data-tip-y"];

/**
 * The part of the canvas the tooltip needs.
 */
interface TipCanvas {
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  getBoundingClientRect(): { readonly left: number; readonly top: number };
}

/**
 * A touch over `names` and the canvas's tooltip, at the zoom `zoom()` answers.
 */
export function nameTouch(
  names: TouchedNames,
  canvas: TipCanvas & {
    addEventListener(
      type: string,
      listener: (event: { readonly offsetX: number; readonly offsetY: number }) => void,
      options: { signal: AbortSignal },
    ): void;
  },
  camera: () => Camera,
  signal: AbortSignal,
): NameTouch {
  const zoom = () => camera().zoom;
  let pressing = false;
  const touch = (point: Point | null, press: boolean): void => {
    const level = zoom();
    const title = point === null ? undefined : names.titleAt(point, level);
    const action = point === null || title !== undefined ? undefined : names.actionAt(point, level);
    names.touchTitle(title ?? null, press ? "press" : "hover");
    names.touchAction(action?.id ?? null, action?.action.id ?? null, press);
  };
  const touched: NameTouch = {
    move(point) {
      const over = point === null ? undefined : names.nameAt(point, zoom());
      const tip = over === undefined || point === null ? "" : names.cutName(over) ?? "";
      // The words and the place are written when the name changes, not on every move.
      if ((canvas.getAttribute("data-tip") ?? "") !== tip) {
        const at = boardToScreen(camera(), point ?? { x: 0, y: 0 });
        const box = canvas.getBoundingClientRect();
        tellTip(canvas, tip, { x: box.left + at.x, y: box.top + at.y });
      }
      if (!pressing) touch(point, false);
    },
    press(point) {
      pressing = true;
      touch(point, true);
    },
    release() {
      pressing = false;
      names.touchTitle(null);
      names.touchAction(null, null);
    },
  };
  // A press on a pill or a button shows it pressed until the pointer lets go (§3.3); the scene's
  // own capturing listener has already landed the glides, so the press hits what is drawn.
  canvas.addEventListener("pointerdown", (event) => {
    touched.press(screenToBoard(camera(), { x: event.offsetX, y: event.offsetY }));
  }, { signal });
  // The press ends where the pointer lets go, or when the browser takes it away.
  for (const end of ["pointerup", "pointercancel"]) {
    canvas.addEventListener(end, () => touched.release(), { signal });
  }
  return touched;
}
