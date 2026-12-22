/// <reference lib="dom" />
/**
 * @module
 * The timer's setup on its own (#1908): the timers plugin's TimerSetup at the top middle of an
 * empty board area, with the fields it opens with and the chime switch on or off. Each Start is
 * recorded in SETUP_STARTS and each Escape in SETUP_CLOSES, so the plays can tell what ran; the
 * chime switch is kept in the story's own state, never on a device.
 */
import { type ReactNode, useState } from "react";
import { TimerSetup } from "../../packages/plugin-timers/src/timerSetup.tsx";

/**
 * The setup story's arguments.
 */
export interface BoardTimerSetupArgs {
  /**
   * The text the minutes field opens with.
   */
  readonly minutes: string;
  /**
   * The text the seconds field opens with.
   */
  readonly seconds: string;
  /**
   * Whether the chime switch opens on.
   */
  readonly chime: boolean;
}

/**
 * Every length the setup started, oldest first, as `minutes:seconds`.
 */
export const SETUP_STARTS: string[] = [];

/**
 * How many times the setup was closed with Escape.
 */
export const SETUP_CLOSES: number[] = [];

/**
 * The setup over an empty board area.
 */
export function BoardTimerSetupStory(args: BoardTimerSetupArgs): ReactNode {
  const [chime, setChime] = useState(args.chime);
  return (
    <div
      className="relative h-screen w-full overflow-hidden"
      style={{ background: "var(--canvas)" }}
      data-board-timer-setup-story=""
    >
      <div
        className="absolute top-3 left-1/2 z-[var(--z-panel)] -translate-x-1/2"
        data-region="timer"
      >
        <TimerSetup
          chime={chime}
          onChime={setChime}
          initial={{ minutes: args.minutes, seconds: args.seconds }}
          onStart={(minutes, seconds) => void SETUP_STARTS.push(`${minutes}:${seconds}`)}
          onClose={() => void SETUP_CLOSES.push(performance.now())}
        />
      </div>
    </div>
  );
}
