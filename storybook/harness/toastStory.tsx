/**
 * @module
 * The board's toast as the page draws it (#1697): one Undo toast in the toast layer, which floats
 * at the window's foot `chrome-inset` from it, for the measure of its place.
 */
import type { ReactNode } from "react";
import { Nui } from "@notorious/ui/kit";
import { ToastLayer } from "../../packages/app/src/toastLayer.tsx";

/**
 * An Undo toast in the page's toast layer.
 */
export function ToastStory(): ReactNode {
  return (
    <ToastLayer>
      <Nui.Toast title="Undid: Move 3 blocks" action="Redo" />
    </ToastLayer>
  );
}
