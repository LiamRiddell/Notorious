/**
 * @module
 * The block with a link that a click follows while the board is only being viewed as slides
 * (#1253): the block drawn topmost at a screen point, when it links somewhere and the keys held do
 * not make the click a selection or a measure. The board controller answers it for a plugin's
 * presentation layer (the presentations plugin, ADR-0396), since it reads the board's scene.
 */
import { linkClickAction, type Point } from "@notorious/canvas";

/**
 * What a presentation reads of the scene to find the link under a click.
 */
export interface LinkScene {
  /**
   * The block drawn topmost at a screen point, or undefined.
   */
  blockAt(screen: Point): string | undefined;
  /**
   * A block as the scene holds it; only whether it links somewhere is read.
   */
  block(id: string): { readonly href?: string | undefined } | undefined;
}

/**
 * The block with a link that a click at `screen` follows while the frames are presented (#1253),
 * or undefined: the block drawn topmost there, when it links somewhere and the keys held do not
 * make the click a selection (Shift) or a measure (Alt). A point off the board finds nothing.
 */
export function linkedBlockAt(
  scene: LinkScene,
  screen: Point,
  held: { readonly shift: boolean; readonly alt: boolean },
): string | undefined {
  const id = scene.blockAt(screen);
  if (id === undefined) return undefined;
  const follows = linkClickAction({
    linked: scene.block(id)?.href !== undefined,
    viewing: true,
    command: false,
    shift: held.shift,
    alt: held.alt,
    editingText: false,
    press: "click",
  });
  return follows === "follow" ? id : undefined;
}
