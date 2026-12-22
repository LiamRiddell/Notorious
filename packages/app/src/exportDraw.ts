/**
 * @module
 * The Export dialog's side of Draw an area (#1735, design specification 4.20.2): the button asks
 * the board for an area while the dialog steps aside with every choice it holds kept (the dialog
 * stays mounted and only its panel is not drawn), takes the area the person keeps, and refuses one
 * that is not an area. The same step is what the command `app.export.draw_area` runs, so a key, a
 * command and the button never differ. A dialog that unmounts while the area is being drawn ends
 * the board's session, so the chrome never stays hidden.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { abandonDrawArea, registerDrawStarter } from "./drawAreaSession.ts";
import {
  type AreaRect,
  type ExportKind,
  ofSelectionOnly,
  takesArea,
  validArea,
} from "./exportOptions.ts";

/**
 * What the dialog asks of the board to draw an area: the area drawn before, and the one kept, or
 * null when the person went back without one.
 */
export type DrawAreaRequest = (current: AreaRect | null) => Promise<AreaRect | null>;

/**
 * Whether the Draw an area button is offered: the board can draw one, the format takes an area, and
 * it is not the diagrams, which are of the board or the selection alone.
 */
export function canDrawArea(kind: ExportKind, draw: DrawAreaRequest | undefined): boolean {
  return draw !== undefined && takesArea(kind) && !ofSelectionOnly(kind);
}

/**
 * Asks the board for an area and answers the one to keep: the area it answered when it is one the
 * export may take (`validArea`), else null, so a rectangle that is not one, no answer, and a board
 * that throws or refuses all leave the dialog as it was. A failure of the board goes to the
 * watchdog, never to the person.
 */
export async function keptArea(
  draw: DrawAreaRequest,
  current: AreaRect | null,
): Promise<AreaRect | null> {
  const kept = await Promise.resolve().then(() => draw(current)).catch((error: unknown) => {
    reportError(error);
    return null;
  });
  // A board that answers something else than an area (undefined, a word) is no area either.
  return typeof kept === "object" && kept !== null && validArea(kept) ? kept : null;
}

/**
 * What the dialog reads of the step: whether it is aside, and the function that starts it.
 */
export interface DrawAreaStep {
  /**
   * Whether the dialog is stepped aside while the board shows the area to draw.
   */
  readonly aside: boolean;
  /**
   * Steps aside, asks the board and takes the answer. A second call while one is open does nothing,
   * and an answer that is not a valid area changes nothing.
   */
  readonly start: () => Promise<void>;
}

/**
 * The most frames the keyboard's hand back waits for the dialog's panel to be drawn again.
 */
const FOCUS_RETRY_FRAMES = 60;

/**
 * How many frames in a row the button must hold the keyboard before the hand back is done: the
 * kit's dialog moves focus into its panel as it opens, which can come after the button is there.
 */
const FOCUS_HELD_FRAMES = 3;

/**
 * Gives the keyboard back to the Draw an area button when the dialog returns from drawing. The
 * panel is drawn again some frames after `aside` turns false, so it tries each frame until the
 * button is there and has held the keyboard for a few frames (the kit's own move of focus into
 * the panel comes first and is overruled), and it gives up after a second, leaving the kit's focus.
 */
function useFocusToDrawButton(aside: boolean): void {
  const wasAside = useRef(false);
  useEffect(() => {
    const returned = wasAside.current && !aside;
    wasAside.current = aside;
    if (!returned) return;
    let frame = 0;
    let tries = 0;
    let held = 0;
    const attempt = () => {
      tries += 1;
      const button = document.querySelector<HTMLElement>("[role='dialog'] [data-draw-button]");
      if (button !== null && document.activeElement !== button) {
        button.focus({ preventScroll: true });
        held = 0;
      } else if (button !== null) held += 1;
      if (held < FOCUS_HELD_FRAMES && tries < FOCUS_RETRY_FRAMES) {
        frame = requestAnimationFrame(attempt);
      }
    };
    frame = requestAnimationFrame(attempt);
    return () => cancelAnimationFrame(frame);
  }, [aside]);
}

/**
 * The dialog's step into Draw an area. `draw` is what the board offers, or undefined where it
 * offers none; `current` is the area drawn before; `choose` takes the area kept.
 */
export function useDrawArea(
  draw: DrawAreaRequest | undefined,
  current: AreaRect | null,
  choose: (area: AreaRect) => void,
): DrawAreaStep {
  const [aside, setAside] = useState(false);
  const open = useRef(false);
  // The newest of what the step needs, so the command that starts it reads what the button reads.
  const latest = useRef({ draw, current, choose });
  latest.current = { draw, current, choose };
  const start = useCallback(async () => {
    const asked = latest.current;
    if (asked.draw === undefined || open.current) return;
    const ask = asked.draw;
    open.current = true;
    setAside(true);
    try {
      const kept = await keptArea(ask, asked.current);
      if (kept !== null) latest.current.choose(kept);
    } finally {
      open.current = false;
      setAside(false);
    }
  }, []);
  useFocusToDrawButton(aside);
  const offered = draw !== undefined;
  useEffect(() => {
    if (!offered) return;
    const unregister = registerDrawStarter(() =>
      void start().catch((error: unknown) => reportError(error))
    );
    return () => {
      unregister();
      // The dialog went while the area was being drawn: the board is told, never left dimmed.
      if (open.current) abandonDrawArea();
    };
  }, [offered, start]);
  return { aside, start };
}
