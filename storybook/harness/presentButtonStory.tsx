/// <reference lib="dom" />
/**
 * @module
 * The Present button in the people island (ADR-0462) on its own: the app's `BoardPresence` over an
 * empty board area with the presentations plugin's `PresentButton` as what follows the people, as
 * the page composes it. The story holds a board with frames (the button is drawn) or without any
 * (it is absent, and the island with it). Every call the button runs is recorded in PRESENT_CALLS
 * for the plays to read.
 */
import { type ReactNode, useRef } from "react";
import { BoardPresence } from "../../packages/app/src/boardChrome.tsx";
import type { PageCall } from "../../packages/app/src/toolSlots.ts";
import { PresentButton } from "../../packages/plugin-presentations/src/presentButton.tsx";

/**
 * The story's arguments.
 */
export interface PresentButtonStoryArgs {
  /**
   * How many frames the board has to present.
   */
  readonly slides: number;
}

/**
 * The calls the button ran, in order, for the plays.
 */
export const PRESENT_CALLS: PageCall[] = [];

/**
 * Keeps the call the button ran.
 */
function record(call: PageCall): void {
  PRESENT_CALLS.push(call);
}

/**
 * The island at the board's top end over an empty board area, holding the Present button.
 */
export function PresentButtonStory(args: PresentButtonStoryArgs): ReactNode {
  PRESENT_CALLS.length = 0;
  const surface = useRef<HTMLDivElement>(null);
  return (
    <div
      className="relative h-screen w-full overflow-hidden"
      style={{ background: "var(--canvas)" }}
      data-present-button-story=""
      ref={surface}
    >
      <BoardPresence
        insets={null}
        surface={surface}
        run={record}
        trailing={<PresentButton slides={args.slides} run={record} />}
      />
    </div>
  );
}
