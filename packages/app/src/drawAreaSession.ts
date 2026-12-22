/**
 * @module
 * The one Draw an area under way in a window (#1735, design specification 4.20.2): the Export
 * dialog asks the board for an area, the board shows the overlay of `drawAreaMode.tsx` with the
 * chrome hidden, and the person's answer goes back to the dialog as the promise `begin` made.
 * One session at a time: a second ask while one is open is refused with no area, so two dialogs, a
 * key and a command can never leave a promise unanswered or the chrome hidden for good. Every end
 * answers the promise once and puts the chrome back as it was, the dialog's unmount mid draw
 * included.
 *
 * ```mermaid
 * flowchart LR
 *   BEGIN["beginDrawArea(current)"] --> OPEN["session open, chrome hidden"]
 *   OPEN -->|"drag, handles, arrows"| OPEN
 *   OPEN -->|"Enter or Export"| DONE["answer the area"]
 *   OPEN -->|"Escape or Back"| BACK["answer the area drawn so far, or none"]
 *   OPEN -->|"dialog unmounts"| GONE["answer none"]
 *   DONE --> END["chrome back, session closed"]
 *   BACK --> END
 *   GONE --> END
 * ```
 */
import { create } from "zustand";
import { settleArea } from "./drawAreaGeometry.ts";
import type { AreaRect } from "./exportOptions.ts";
import { useBoardStore } from "./store/boardStore.ts";

/**
 * The session the board shows: the area on it now, and whether the person drew or changed one.
 */
export interface DrawingArea {
  /**
   * The rectangle on the board now, in board units, or null while none is drawn.
   */
  readonly area: AreaRect | null;
  /**
   * Whether the person drew, moved or resized an area in this session, which Escape then keeps.
   */
  readonly changed: boolean;
}

/**
 * What the board reads of the session.
 */
interface DrawAreaState {
  readonly active: DrawingArea | null;
}

/**
 * The session as the board reads it, null while none is open.
 */
export const useDrawAreaStore = create<DrawAreaState>()(() => ({ active: null }));

/**
 * Answers the open session's promise, set while one is open.
 */
let answer: ((area: AreaRect | null) => void) | null = null;

/**
 * Whether the chrome was hidden before the session, to put it back as it was.
 */
let chromeWasHidden = false;

/**
 * What the Export dialog does for the Draw an area button, set while its dialog is open, so the
 * command `app.export.draw_area` does what the button does.
 */
let starter: (() => void) | null = null;

/**
 * Whether a session is open.
 */
export function drawingArea(): boolean {
  return useDrawAreaStore.getState().active !== null;
}

/**
 * Opens a session at `current` (the area drawn before, or null) and answers the area the person
 * keeps, or null when they went back without drawing one. The chrome fades out for it. Refused with
 * null at once when a session is already open: the first one is left as it is. A board that fails
 * while the session opens (its store throws mid-update) leaves no session and the chrome as it was,
 * and the failure goes on to whoever asked, who hands it to the watchdog.
 */
export function beginDrawArea(current: AreaRect | null): Promise<AreaRect | null> {
  if (drawingArea()) return Promise.resolve(null);
  const settled = current === null ? null : settleArea(current);
  const board = useBoardStore.getState();
  chromeWasHidden = board.chromeHidden;
  try {
    board.setChromeHidden(true);
    useDrawAreaStore.setState({ active: { area: settled, changed: false } });
  } catch (error: unknown) {
    // Half opened: put the chrome back and close the session, then let the failure through.
    useDrawAreaStore.setState({ active: null });
    useBoardStore.getState().setChromeHidden(chromeWasHidden);
    throw error;
  }
  return new Promise((resolve) => {
    answer = resolve;
  });
}

/**
 * Closes the session with `result`: answers the promise once, puts the chrome back as it was and
 * clears the session. A call with none open does nothing.
 */
function end(result: AreaRect | null): void {
  const resolve = answer;
  answer = null;
  if (resolve === null) return;
  useBoardStore.getState().setChromeHidden(chromeWasHidden);
  useDrawAreaStore.setState({ active: null });
  resolve(result);
}

/**
 * Sets the area on the board, as a drag, a handle or an arrow made it. An area that cannot be
 * settled (a number that is not finite) is ignored, and a call with no session open does nothing.
 */
export function setDrawnArea(area: AreaRect): void {
  const { active } = useDrawAreaStore.getState();
  if (active === null) return;
  const settled = settleArea(area);
  if (settled === null) return;
  useDrawAreaStore.setState({ active: { area: settled, changed: true } });
}

/**
 * Enter or Export: ends the session with the area drawn. Answers whether it ended; with no area
 * drawn there is nothing to export, so it stays open.
 */
export function confirmDrawArea(): boolean {
  const { active } = useDrawAreaStore.getState();
  if (active === null || active.area === null) return false;
  end(active.area);
  return true;
}

/**
 * Escape or Back: ends the session and keeps what the person drew in it, or none when they drew
 * nothing, so the dialog's previous area stays as it was.
 */
export function leaveDrawArea(): void {
  const { active } = useDrawAreaStore.getState();
  end(active !== null && active.changed ? active.area : null);
}

/**
 * Ends the session with no area because whoever asked for it is gone (the dialog unmounted).
 */
export function abandonDrawArea(): void {
  end(null);
}

/**
 * Registers what the Draw an area button does, for the command; returns the function that takes it
 * away, which the dialog runs as it closes.
 */
export function registerDrawStarter(start: () => void): () => void {
  starter = start;
  return () => {
    if (starter === start) starter = null;
  };
}

/**
 * Whether a dialog that can draw an area is open and none is being drawn.
 */
export function canStartDrawArea(): boolean {
  return starter !== null && !drawingArea();
}

/**
 * Starts the open dialog's Draw an area, as its button does; false when there is no such dialog or
 * a session is open.
 */
export function startDrawArea(): boolean {
  if (starter === null || drawingArea()) return false;
  starter();
  return true;
}
