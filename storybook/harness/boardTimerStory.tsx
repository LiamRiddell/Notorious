/// <reference lib="dom" />
/**
 * @module
 * The board timer's card on its own (#993, ADR-0240): the timers plugin's TimerCard at the top middle of an
 * empty board area, the person's own timer or someone else's, running, paused or about to end,
 * drawn by the app's own part. Each press is recorded in TIMER_CALLS and runs through the app's
 * own timer keeper, so Pause pauses and +1 min adds a minute as on a board; each chime is
 * recorded in TIMER_CHIMES instead of being played.
 */
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { TimerCard } from "../../packages/plugin-timers/src/boardTimerCard.tsx";

/**
 * The timers plugin's card, for the stories of packages that may not import a plugin package
 * (the app's language stories, ADR-0364): a story reaches it through the harness.
 */
export { TimerCard };
import { BoardTimerKeeper } from "../../packages/plugin-timers/src/boardTimerKeeper.ts";
import type { ShownTimer, TimerChange } from "../../packages/plugin-timers/src/boardTimer.ts";
import type { PageCall } from "../../packages/app/src/toolSlots.ts";
import type { PresenceEntry } from "../../packages/app/src/types.ts";

/**
 * The timer story's arguments.
 */
export interface BoardTimerArgs {
  /**
   * How long the timer has left when the story opens, in milliseconds.
   */
  readonly left: number;
  /**
   * Its whole length, in milliseconds.
   */
  readonly length: number;
  /**
   * Whether it opens paused.
   */
  readonly paused: boolean;
  /**
   * Whose it is: the person's own, or Ayo's.
   */
  readonly own: boolean;
}

/**
 * Every command the card ran, oldest first.
 */
export const TIMER_CALLS: PageCall[] = [];

/**
 * When each chime played, on the page's clock.
 */
export const TIMER_CHIMES: number[] = [];

/**
 * What each `app.timer.*` command changes.
 */
const CHANGES: Readonly<Record<string, TimerChange>> = {
  "app.timer.pause": { kind: "pause" },
  "app.timer.resume": { kind: "resume" },
  "app.timer.add_minute": { kind: "add_minute" },
  "app.timer.stop": { kind: "stop" },
};

/**
 * Ayo's presence carrying the timer the story opens with.
 */
function ayo(args: BoardTimerArgs): PresenceEntry {
  return {
    kind: "person",
    name: "Ayo",
    session: "s2",
    cursor: null,
    selection: [],
    timer: { left: args.left, length: args.length, paused: args.paused },
  };
}

/**
 * A keeper holding the timer the story opens with, which tells `show` of each change, and the
 * story's clock: the page's, moved on by the time the person's own timer has already run.
 */
function storyKeeper(
  args: BoardTimerArgs,
  show: { tell: (timer: ShownTimer | null) => void },
) {
  const skew = { ms: 0 };
  const clock = () => performance.now() + skew.ms;
  const keeper = new BoardTimerKeeper({
    now: clock,
    send: () => {},
    show: (timer) => show.tell(timer),
    self: () => ({ session: "s1", name: "Sam" }),
    every: () => () => {},
  });
  if (!args.own) {
    keeper.hear([ayo(args)]);
    return { keeper, clock };
  }
  // The person's own: started for its length, run down to `left`, then paused if asked.
  keeper.change({ kind: "start", minutes: args.length / 60_000 });
  skew.ms = args.length - args.left;
  if (args.paused) keeper.change({ kind: "pause" });
  return { keeper, clock };
}

/**
 * The card over an empty board area, with its timer kept as the app keeps it.
 */
export function BoardTimerStory(args: BoardTimerArgs): ReactNode {
  const [, setRevision] = useState(0);
  const { keeper, clock, show } = useMemo(() => {
    // A fresh story starts with nothing run or heard; changes draw again once it is mounted.
    TIMER_CALLS.length = 0;
    TIMER_CHIMES.length = 0;
    const show = { tell: (_: ShownTimer | null) => {} };
    return { ...storyKeeper(args, show), show };
  }, [args]);
  useEffect(() => {
    show.tell = () => setRevision((revision) => revision + 1);
  }, [show]);
  const timer = keeper.shown;
  const run = (call: PageCall) => {
    TIMER_CALLS.push(call);
    const change = CHANGES[call.command];
    if (change !== undefined) keeper.change(change);
  };
  return (
    <div
      className="relative h-screen w-full overflow-hidden"
      style={{ background: "var(--canvas)" }}
      data-board-timer-story=""
    >
      {timer === null ? null : (
        <div
          className="absolute top-3 left-1/2 z-[var(--z-panel)] -translate-x-1/2"
          data-region="timer"
        >
          <TimerCard
            shown={timer}
            run={run}
            now={clock}
            chime={() => void TIMER_CHIMES.push(performance.now())}
          />
        </div>
      )}
    </div>
  );
}
