/**
 * @module
 * The pure parts of the timer's setup (#1908): the presets, reading the minutes and seconds
 * fields as a person types them, the problem a length has (shown in the field by its words), and
 * the chime switch as this device keeps it. Nothing here touches the page, so every part is
 * tested on its own.
 *
 * ```mermaid
 * flowchart LR
 *   FIELDS["Minutes and seconds text"] --> READ["readSetup: whole numbers or a problem"]
 *   PRESET["A preset chip"] --> FIELDS
 *   READ -->|"a length"| START["app.timer.start { minutes, seconds }"]
 *   READ -->|"a problem"| WORDS["the words shown in the field"]
 * ```
 */
import { boolean, check, object } from "@notorious/validation";
import { ignoreExpected } from "@notorious/validation/errors";
import type { DeviceStorage } from "@notorious/app/plugin";
import { MAX_TIMER_MINUTES, timerLengthRefusal } from "./timerCommands.ts";

/**
 * The lengths the setup offers as chips, in minutes: 1, 3, 5, 10 and 15.
 */
export const TIMER_PRESETS = Object.freeze([1, 3, 5, 10, 15] as const);

/**
 * What is wrong with the fields, by the word that says it: a field that is no whole number in its
 * range, a length under 10 seconds, or one over 6 hours.
 */
export type SetupProblem = "minutes" | "seconds" | "short" | "long";

/**
 * The fields read: a length in whole minutes and seconds, or the problem with them.
 */
export type SetupReading =
  | { readonly ok: true; readonly minutes: number; readonly seconds: number }
  | { readonly ok: false; readonly problem: SetupProblem };

/**
 * A field's text as a whole number from 0 to `max`, or null: blank reads as 0, anything that is
 * not plain digits (a fraction, a sign, an exponent, a word) reads as none.
 */
function wholeNumber(text: string, max: number): number | null {
  const trimmed = text.trim();
  if (trimmed === "") return 0;
  if (!/^[0-9]{1,6}$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return value <= max ? value : null;
}

/**
 * Reads the minutes and seconds fields as typed, in that order of blame: minutes 0 to 360, seconds
 * 0 to 59, then the length as a whole from 10 seconds to 6 hours.
 */
export function readSetup(minutesText: string, secondsText: string): SetupReading {
  const minutes = wholeNumber(minutesText, MAX_TIMER_MINUTES);
  if (minutes === null) return { ok: false, problem: "minutes" };
  const seconds = wholeNumber(secondsText, 59);
  if (seconds === null) return { ok: false, problem: "seconds" };
  const refusal = timerLengthRefusal(minutes * 60 + seconds);
  return refusal === null ? { ok: true, minutes, seconds } : { ok: false, problem: refusal };
}

/**
 * The key the chime switch is kept under on this device.
 */
export const CHIME_KEY = "timer.chime";

/**
 * What the kept chime choice reads as.
 */
const KEPT_CHIME = object({ on: boolean() });

/**
 * Whether the chime is on, as this device keeps it: on until the person turns it off, and on for
 * none kept, a storage that throws or anything that does not read.
 */
export function readChime(storage: DeviceStorage | null): boolean {
  try {
    const raw = storage?.getItem(CHIME_KEY) ?? null;
    if (raw === null || raw.length > 64) return true;
    const read = check(KEPT_CHIME, JSON.parse(raw));
    return read.ok ? read.value.on : true;
  } catch (error) {
    // Storage that refuses (a DOMException), or text that is not JSON (a SyntaxError): on.
    ignoreExpected(error, DOMException, SyntaxError);
    return true;
  }
}

/**
 * Keeps the chime choice on this device; a storage that refuses loses the choice, nothing more.
 */
export function keepChime(storage: DeviceStorage | null, on: boolean): void {
  try {
    storage?.setItem(CHIME_KEY, JSON.stringify({ on }));
  } catch (error) {
    // A page that refuses storage (a DOMException) keeps no choice.
    ignoreExpected(error, DOMException);
  }
}
