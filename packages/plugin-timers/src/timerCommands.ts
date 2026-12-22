/**
 * @module
 * The timers plugin's commands (#993, ADR-0240): `app.timer.start`, `pause`, `resume`,
 * `add_minute` and `stop`, view commands run by the window that shows the board, so each is in the
 * command palette and in the registry the MCP gateway reads while the plugin is on. They are data
 * only, read by the core and the page alike, so this file imports nothing but the command
 * interface.
 */
import {
  type CommandPlugin,
  number,
  object,
  optional,
  type ViewCommand,
} from "@notorious/commands";

/**
 * The longest board timer `app.timer.start` sets, in minutes: 6 hours (#993, ADR-0240).
 */
export const MAX_TIMER_MINUTES = 360;

/**
 * How long `app.timer.start` runs a board timer for when no length is given, in minutes.
 */
export const DEFAULT_TIMER_MINUTES = 5;

/**
 * The shortest board timer, in seconds (#1908): 10 seconds.
 */
export const MIN_TIMER_SECONDS = 10;

/**
 * The longest board timer, in seconds (#1908): 6 hours.
 */
export const MAX_TIMER_SECONDS = MAX_TIMER_MINUTES * 60;

/**
 * The input of `app.timer.start` (#993, #1908): how long the board timer runs for, in whole
 * minutes and whole seconds. A length is checked as a whole by `timerLengthRefusal`.
 */
export const TIMER_START_INPUT = object({
  minutes: optional(number({
    min: 0,
    max: MAX_TIMER_MINUTES,
    whole: true,
    description:
      `Whole minutes, 0 to ${MAX_TIMER_MINUTES}; left out, ${DEFAULT_TIMER_MINUTES} when no seconds are given, else 0`,
  })),
  seconds: optional(number({
    min: 0,
    max: 59,
    whole: true,
    description: "Whole seconds, 0 to 59, added to the minutes",
  })),
});

/**
 * The timer's length in whole seconds for the minutes and seconds given: no minutes and no seconds
 * is the default of 5 minutes, and seconds alone are only seconds.
 */
export function timerLengthSeconds(
  minutes: number | undefined,
  seconds: number | undefined,
): number {
  const wholeMinutes = minutes ?? (seconds === undefined ? DEFAULT_TIMER_MINUTES : 0);
  return wholeMinutes * 60 + (seconds ?? 0);
}

/**
 * Why a length of `total` seconds cannot be a board timer, or null when it can: a timer runs from
 * 10 seconds to 6 hours, and the refusal says so by name (#1908).
 */
export function timerLengthRefusal(total: number): "short" | "long" | null {
  if (!Number.isFinite(total) || total < MIN_TIMER_SECONDS) return "short";
  return total > MAX_TIMER_SECONDS ? "long" : null;
}

/**
 * The input of `app.timer.read`, which takes none.
 */
const NOTHING_TO_READ = object({});

/**
 * The input of the commands that take none.
 */
const NOTHING = object({});

/**
 * One timer command, a view command that writes nothing to the board.
 */
function view<Input>(
  name: string,
  title: string,
  description: string,
  input: ViewCommand<Input>["input"],
  keys?: ViewCommand<Input>["keys"],
  effect: ViewCommand<Input>["effect"] = "write",
): ViewCommand<Input> {
  return {
    kind: "view",
    name,
    title,
    description,
    effect,
    input,
    ...(keys === undefined ? {} : { keys }),
  };
}

/**
 * The timer commands, in the order the palette and the tool list show them.
 */
export const TIMER_COMMANDS: readonly ViewCommand[] = Object.freeze([
  view(
    "app.timer.start",
    "Start a timer",
    "Starts a board timer everyone on the board sees (#993, ADR-0240): a countdown of " +
      "`minutes` (whole, 0 to 360) and `seconds` (whole, 0 to 59), 5 minutes when both are left " +
      "out, at the top of the board, with a soft chime on each screen that has it on when it " +
      "ends. A length is 10 seconds to 6 hours and is refused outside it. Starting again " +
      "replaces your own timer. Your presence carries it, so it goes when you leave the board, " +
      "and only you can pause, resume, extend or stop it.",
    TIMER_START_INPUT,
  ),
  view(
    "app.timer.setup",
    "Set the timer",
    "Opens the timer's setup, as the View menu's Timer row does (#1908): minutes and seconds, " +
      "presets of 1, 3, 5, 10 and 15 minutes, the chime switch and Start. With a timer of your " +
      "own running it moves focus to the timer instead, where Space pauses and resumes it.",
    NOTHING,
    [{ keys: "Ctrl+Alt+T", when: "board" }],
  ),
  view(
    "app.timer.read",
    "Read the timer",
    "Says the board timer shown in the live region: the time left, whether it is paused and " +
      "whose it is (#1908). Changes nothing; with no timer it says so.",
    NOTHING_TO_READ,
    undefined,
    "read",
  ),
  view(
    "app.timer.pause",
    "Pause the timer",
    "Pauses the board timer you started (#993), holding the time left for everyone. Refused " +
      "when you have no timer on this board; a paused timer stays paused.",
    NOTHING,
  ),
  view(
    "app.timer.resume",
    "Resume the timer",
    "Runs the board timer you paused again from the time it held (#993). Refused when you " +
      "have no timer on this board; a running timer keeps running.",
    NOTHING,
  ),
  view(
    "app.timer.add_minute",
    "Add a minute to the timer",
    "Adds one minute to the board timer you started (#993), to the time left and to its " +
      "length, paused or running, up to 6 hours in all. Refused when you have no timer on " +
      "this board.",
    NOTHING,
  ),
  view(
    "app.timer.stop",
    "Stop the timer",
    "Stops the board timer you started and takes it off everyone's board (#993). With no " +
      "timer, it changes nothing.",
    NOTHING,
  ),
]);

/**
 * What the timers plugin hands the command registry of every process (ADR-0364).
 */
export const TIMERS_COMMANDS: CommandPlugin = Object.freeze({
  plugin: "timers",
  commands: TIMER_COMMANDS,
});
