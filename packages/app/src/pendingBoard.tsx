/**
 * @module
 * The screen of a board being made (#2053, ADR-0434 §14): the board's empty canvas at once, in
 * its final layout, under the new board's name in the title bar, with no spinner. It is busy for
 * assistive technology and says which board is opening; every key and press aimed at it is held
 * (`InputHold`) and played to the board once it is ready. Once the core has made the board, the
 * board loads under this canvas (`covers`), which stays until the board is ready, so neither the
 * board left behind nor a half-drawn screen shows meanwhile.
 */
import type { ReactNode } from "react";
import { useTranslate } from "./language.ts";

/**
 * The empty canvas of board `name` while the core makes it.
 */
export function PendingBoardScreen(
  props: { readonly name: string; readonly covers?: boolean },
): ReactNode {
  const translate = useTranslate();
  return (
    <main
      data-pending-board=""
      aria-busy="true"
      aria-label={translate("board.opening", { name: props.name })}
      className={props.covers === true
        ? "nui-canvas absolute inset-0 z-[var(--z-overlay)] overflow-hidden"
        : "nui-canvas relative h-full w-full overflow-hidden"}
    />
  );
}
