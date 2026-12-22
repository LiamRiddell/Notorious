/**
 * @module
 * How the timer commands run on the board's screen (#993, ADR-0240): each reaches the open
 * board's timers part through the board's port (`BoardPort.part`, ADR-0364). Pause, resume and
 * add a minute are refused by name when the person has no timer on the board; stopping with none
 * changes nothing, as releasing with no one brought does.
 */
import { PageCommandError, type PluginHandler, type PluginPort } from "@notorious/app/plugin";
import type { TimerChange } from "./boardTimer.ts";
import { TimerBoardPart } from "./timerBoardPart.ts";
import { TIMER_START_INPUT, timerLengthRefusal, timerLengthSeconds } from "./timerCommands.ts";
import { TIMER_SETUP } from "./timerSetupStore.ts";

/**
 * The open board's timers part, or a refusal by name when the board has none (a page composed
 * without the timers plugin's part).
 */
function timers(port: PluginPort, command: string): TimerBoardPart {
  const part = port.part("timers");
  if (!(part instanceof TimerBoardPart)) {
    throw new PageCommandError(`${command}: this board has no timers`);
  }
  return part;
}

/**
 * `app.timer.start`: starts the person's board timer for the minutes and seconds asked, or 5
 * minutes. A length under 10 seconds or over 6 hours is refused by name, and starts nothing.
 */
function startTimer(input: unknown, port: PluginPort): void {
  const { minutes, seconds } = TIMER_START_INPUT.read(input, "input");
  const total = timerLengthSeconds(minutes, seconds);
  const refusal = timerLengthRefusal(total);
  if (refusal !== null) {
    throw new PageCommandError(
      `app.timer.start: a timer runs from 10 seconds to 6 hours, not ${total} seconds`,
    );
  }
  timers(port, "app.timer.start").change({
    kind: "start",
    minutes: Math.floor(total / 60),
    seconds: total % 60,
  });
  TIMER_SETUP.setOpen(false);
}

/**
 * `app.timer.setup`: opens the setup, or with a timer of the person's own running asks for focus
 * on its island, where Space pauses and resumes it.
 */
function setupTimer(_: unknown, port: PluginPort): void {
  timers(port, "app.timer.setup");
  if (ownTimerIs(port, "any")) TIMER_SETUP.askFocus();
  else TIMER_SETUP.setOpen(true);
}

/**
 * `app.timer.read`: says the shown timer in the board's live region, changing nothing.
 */
function readTimer(_: unknown, port: PluginPort): void {
  timers(port, "app.timer.read").readAloud();
}

/**
 * Whether the person's own timer is in `state` on this board: running, paused, or either.
 */
export function ownTimerIs(port: PluginPort, state: "running" | "paused" | "any"): boolean {
  const part = port.part("timers");
  const own = part instanceof TimerBoardPart ? part.own : null;
  if (own === null) return false;
  return state === "any" || (state === "paused") === own.paused;
}

/**
 * A handler that changes the person's own board timer, refused by name when they have none, and
 * offered (the palette, the menus) only while its timer is in `state`.
 */
function ownTimer(
  command: string,
  change: TimerChange,
  state: "running" | "paused" | "any",
): PluginHandler {
  return {
    available: (_, port) => ownTimerIs(port, state),
    run: (_, port) => {
      if (!timers(port, command).change(change)) {
        throw new PageCommandError(`${command}: you have no timer on this board`);
      }
    },
  };
}

/**
 * `app.timer.stop`: stops the person's own timer; with none, or no timers part, nothing changes.
 */
function stopTimer(_: unknown, port: PluginPort): void {
  const part = port.part("timers");
  if (part instanceof TimerBoardPart) part.change({ kind: "stop" });
}

/**
 * The timer commands' handlers, by name.
 */
export const TIMER_HANDLERS: Readonly<Record<string, PluginHandler>> = Object.freeze({
  "app.timer.start": { run: startTimer },
  "app.timer.setup": { run: setupTimer },
  "app.timer.read": { run: readTimer },
  "app.timer.pause": ownTimer("app.timer.pause", { kind: "pause" }, "running"),
  "app.timer.resume": ownTimer("app.timer.resume", { kind: "resume" }, "paused"),
  "app.timer.add_minute": ownTimer("app.timer.add_minute", { kind: "add_minute" }, "any"),
  "app.timer.stop": { run: stopTimer, available: (_, port) => ownTimerIs(port, "any") },
});
