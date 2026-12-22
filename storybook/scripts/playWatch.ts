/**
 * @module
 * What the picture job reads of a story's play (#3014). Storybook ends a story whose play threw in
 * the same last phase, `finished`, as one whose play passed, so the phase cannot tell a picture of
 * a played story from a picture of one stopped half way. The play says so on the preview's channel
 * instead (`playFunctionThrewException`, `storyThrewException`, `storyErrored`,
 * `unhandledErrorsWhilePlaying`, and `storyFinished` with an error), so a script the page runs
 * before its own (`playWatchScript`) listens from the moment the channel exists and keeps what it
 * heard, and `playFailure` reads that record after the story has settled. A story the watch could
 * not listen to, or one whose play never reached its end, is refused too: a picture is taken only
 * of a play that was watched and finished well.
 */

/**
 * The page's global that holds the record of the play, which `PLAY_RESULT` reads.
 */
export const PLAY_RECORD = "__notoriousPlay";

/**
 * A script for the page that answers the record of the play: what the watch heard, or null when no
 * watch was installed.
 */
export const PLAY_RESULT = `globalThis.${PLAY_RECORD} ?? null`;

/**
 * The most failures the record keeps, and the most characters of each: a play that fails in a loop
 * or throws a huge message costs the page no more than a short one.
 */
const MOST_FAILURES = 5;
const MOST_CHARACTERS = 300;

/**
 * Listens to the preview's channel from the moment Storybook makes it, and keeps on the holder, as
 * `__notoriousPlay`, whether it could listen, whether the story finished, and what failed. It runs
 * inside the page as written (`playWatchScript`), so it uses nothing from outside.
 */
export function watchPlay(holder: object): void {
  const record: { watching: boolean; finished: boolean; failures: string[] } = {
    watching: false,
    finished: false,
    failures: [],
  };
  // The words of an error as the channel serializes it, or of a list of them, never the stack.
  const wordsOf = (payload: unknown): string => {
    const first = Array.isArray(payload) ? payload[0] : payload;
    const message = typeof first === "object" && first !== null
      ? Reflect.get(first, "message")
      : first;
    return String(message ?? "").slice(0, 300);
  };
  const note = (kind: string) => (payload: unknown) => {
    if (record.failures.length < 5) record.failures.push(`${kind}: ${wordsOf(payload)}`);
  };
  const watch = (channel: unknown): void => {
    if (typeof channel !== "object" || channel === null) return;
    const on = Reflect.get(channel, "on");
    if (typeof on !== "function") return;
    const listen = (name: string, handler: (payload: unknown) => void) =>
      Reflect.apply(on, channel, [name, handler]);
    listen("playFunctionThrewException", note("the play threw"));
    listen("storyThrewException", note("the story threw"));
    listen("storyErrored", note("the story could not render"));
    listen("unhandledErrorsWhilePlaying", note("unhandled errors while it played"));
    listen("storyFinished", (payload: unknown) => {
      record.finished = true;
      const failed = typeof payload === "object" && payload !== null &&
        Reflect.get(payload, "status") === "error";
      if (failed && record.failures.length === 0) note("the story finished with an error")("");
    });
    record.watching = true;
  };
  let channel: unknown;
  // Storybook assigns the channel to this global once, before it renders anything.
  Object.defineProperty(holder, "__STORYBOOK_ADDONS_CHANNEL__", {
    configurable: true,
    get: () => channel,
    set: (next: unknown) => {
      channel = next;
      watch(next);
    },
  });
  Object.defineProperty(holder, "__notoriousPlay", { configurable: true, value: record });
}

/**
 * The script a page runs before its own, which starts the watch (`watchPlay`).
 */
export function playWatchScript(): string {
  return `(${watchPlay.toString()})(globalThis);`;
}

/**
 * Why a story's picture must not be taken as a played story's, or null when the play was watched,
 * finished and failed nothing. `result` is what the page answered to `PLAY_RESULT`, read without
 * trusting it: anything that is not a record of a watch that ran is refused.
 */
export function playFailure(result: unknown): string | null {
  if (typeof result !== "object" || result === null) return "the play could not be watched";
  if (Reflect.get(result, "watching") !== true) return "the play could not be watched";
  const failures: unknown = Reflect.get(result, "failures");
  const heard = Array.isArray(failures)
    ? failures.filter((one): one is string => typeof one === "string").slice(0, MOST_FAILURES)
    : [];
  if (heard.length > 0) {
    return heard.map((one) => one.slice(0, MOST_CHARACTERS)).join("; ");
  }
  if (Array.isArray(failures) && failures.length > 0) return "the play failed";
  if (Reflect.get(result, "finished") !== true) return "the play did not reach its end";
  return null;
}
