/**
 * @module
 * The messages the development server pushes to every open tab (docs/architecture/dev-feedback.md,
 * Live updates), and the build status file the watcher writes. Both are read through schemas: the
 * status file is a file another process wrote, and a tab reads only what these schemas allow.
 */
import {
  boolean,
  check,
  type Infer,
  literal,
  number,
  object,
  oneOf,
  optional,
  text,
} from "@notorious/validation";

/**
 * The most characters of a build error shown in the page.
 */
export const MAX_ERROR_CHARACTERS = 4_000;

/**
 * The most characters of a style sheet pushed to a tab.
 */
export const MAX_STYLE_CHARACTERS = 4_000_000;

/**
 * The kinds of message a tab receives.
 */
export const LIVE_EVENT_KINDS = [
  "hello",
  "reload",
  "css",
  "error",
  "clear",
  "building",
  "hot",
] as const;

/**
 * One message pushed to a tab. `hello` opens a connection and carries the build served and the
 * error showing, so a tab that reconnects learns what it missed.
 */
export const liveEventSchema = object({
  kind: oneOf(LIVE_EVENT_KINDS),
  build: optional(text({ max: 128 })),
  css: optional(text({ max: MAX_STYLE_CHARACTERS })),
  message: optional(text({ max: MAX_ERROR_CHARACTERS })),
  // `hot` names the component file (`file`) and where its patch is served (`patch`), or carries the
  // plain reason no patch was made (`message`); `reload` says `covered` when a patch already holds
  // what the new build holds (ADR-0641).
  file: optional(text({ max: 300 })),
  patch: optional(text({ max: 200 })),
  covered: optional(boolean()),
});

/**
 * One message pushed to a tab.
 */
export type LiveEvent = Infer<typeof liveEventSchema>;

/**
 * The states of the watcher's build.
 */
export const BUILD_STATES = ["building", "ok", "error"] as const;

/**
 * What the watcher writes beside the bundle after each build.
 */
export const buildStatusSchema = object({
  version: literal(1),
  state: oneOf(BUILD_STATES),
  message: text({ max: MAX_ERROR_CHARACTERS }),
  at: number({ min: 0, max: 8_640_000_000_000_000, whole: true }),
});

/**
 * One build status.
 */
export type BuildStatus = Infer<typeof buildStatusSchema>;

/**
 * Reads the text of a status file: the status, or null when it is not one (half written, edited
 * by hand, or from another version).
 */
export function readBuildStatus(source: string): BuildStatus | null {
  let value: unknown;
  try {
    value = JSON.parse(source);
  } catch (error) {
    // Half a file reads as no status; anything but a syntax error is not expected here.
    if (!(error instanceof SyntaxError)) throw error;
    return null;
  }
  const result = check(buildStatusSchema, value, "status");
  return result.ok ? result.value : null;
}

/**
 * A terminal color code: the escape character, a bracket, numbers and a letter.
 */
const COLOR_CODE = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*[A-Za-z]`, "g");

/**
 * Keeps `message` to what a page shows: its first lines, without terminal color codes, capped.
 */
export function plainMessage(message: string): string {
  const plain = message.replace(COLOR_CODE, "");
  return plain.trim().slice(0, MAX_ERROR_CHARACTERS);
}
