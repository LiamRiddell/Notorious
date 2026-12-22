/**
 * @module
 * What a second start asks of the copy already running (#246, ADR-0256). Besides "bring your
 * window forward", it hands over its command line: the first argument that is not a flag, if it
 * is a folder path, is the vault the person started Notorious on. The second start resolves the
 * path against its own working directory, since the running copy does not know it, and sends it
 * as a small JSON body; the running copy reads it again, because it comes from outside: a path
 * that is not absolute, is too long, holds a control, invisible or direction character, or a
 * body that is too big or not JSON, is no request, and the window still comes forward.
 *
 * Reading it is all this module does. Acting on `vault` waits for a window of its own per vault
 * (docs/architecture/desktop-shell.md); until then the running copy brings its window forward and
 * says what it was asked.
 */
import { isAbsolute, resolve } from "@std/path";
import { isHiddenCharacter } from "@notorious/protocol";
import {
  checkJson,
  fieldsOf,
  type InferReadonly,
  nullable,
  text,
  withFallback,
} from "@notorious/validation";

/**
 * The longest folder path a launch may name, in UTF-16 units.
 */
export const MAX_LAUNCH_PATH = 1_024;

/**
 * The most arguments looked at; a command line that long is not a person's.
 */
export const MAX_LAUNCH_ARGUMENTS = 32;

/**
 * The most bytes of a launch the running copy reads. A launch is one path and a few quotes.
 */
export const MAX_LAUNCH_BODY = 4_096;

/**
 * What a start asks for besides the window: the vault folder it was started on, or null.
 */
export const LAUNCH_REQUEST = fieldsOf({
  vault: withFallback(nullable(text({ max: MAX_LAUNCH_PATH })), null),
});

/**
 * A launch, typed from `LAUNCH_REQUEST`.
 */
export type LaunchRequest = InferReadonly<typeof LAUNCH_REQUEST>;

/**
 * A start that asks for nothing but the window.
 */
export const NO_LAUNCH: LaunchRequest = Object.freeze({ vault: null });

/**
 * The start of an address with a scheme, as opposed to a path: `notorious://`, `https://`.
 */
const ADDRESS = /^[A-Za-z][A-Za-z0-9+.-]*:\/\//;

/**
 * Whether `path` is a path the running copy will read: absolute, within the limit, and made of
 * characters a person can see. A control character, a zero-width one or a direction override is
 * how a folder name reads as something else.
 */
export function isLaunchPath(path: string): boolean {
  if (path.length === 0 || path.length > MAX_LAUNCH_PATH || !isAbsolute(path)) return false;
  for (const character of path) {
    const point = character.codePointAt(0);
    if (point === undefined || isHiddenCharacter(point)) return false;
  }
  return true;
}

/**
 * The launch a start with `args` makes from `workingDirectory`: its first argument that is not a
 * flag, resolved to an absolute path, or nothing when that is not a path the running copy would
 * read. Only the first `MAX_LAUNCH_ARGUMENTS` arguments are looked at.
 */
export function launchRequestOf(
  args: readonly string[],
  workingDirectory: string,
): LaunchRequest {
  for (const argument of args.slice(0, MAX_LAUNCH_ARGUMENTS)) {
    if (argument.startsWith("-")) continue;
    // An address (notorious://, https://) is not a folder, and must not be read as a relative one.
    if (ADDRESS.test(argument)) return NO_LAUNCH;
    if (argument.length === 0 || argument.length > MAX_LAUNCH_PATH) return NO_LAUNCH;
    const path = resolve(workingDirectory, argument);
    return isLaunchPath(path) ? { vault: path } : NO_LAUNCH;
  }
  return NO_LAUNCH;
}

/**
 * Reads the body of a request to open: a launch, or `NO_LAUNCH` for a body that is empty, not
 * JSON, too long or names a path that is not one.
 */
export function readLaunchRequest(body: string): LaunchRequest {
  if (body.length === 0 || body.length > MAX_LAUNCH_BODY) return NO_LAUNCH;
  const read = checkJson(LAUNCH_REQUEST, body);
  if (!read.ok) return NO_LAUNCH;
  return read.value.vault !== null && isLaunchPath(read.value.vault) ? read.value : NO_LAUNCH;
}

/**
 * The chunks joined into one text. A character cut by a chunk edge is whole again here, and one
 * that is not valid UTF-8 reads as the replacement character, never as an error.
 */
function joinedText(chunks: readonly Uint8Array[], size: number): string {
  const whole = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    whole.set(chunk, at);
    at += chunk.byteLength;
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(whole);
}

/**
 * The text of a request's body, read no further than `MAX_LAUNCH_BODY` bytes: a longer body is
 * canceled and reads as empty, so a caller cannot make the running copy hold a huge one.
 */
export async function readBoundedBody(
  request: { readonly headers: Headers; readonly body: ReadableStream<Uint8Array> | null },
): Promise<string> {
  // A body that says it is too long is not read at all.
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (!Number.isFinite(declared) || declared > MAX_LAUNCH_BODY) {
    await request.body?.cancel();
    return "";
  }
  const reader = request.body?.getReader();
  if (reader === undefined) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const part = await reader.read();
    if (part.done) break;
    size += part.value.byteLength;
    // A body that said it was short and is not is cut off at the limit.
    if (size > MAX_LAUNCH_BODY) {
      await reader.cancel();
      return "";
    }
    chunks.push(part.value);
  }
  return joinedText(chunks, size);
}
