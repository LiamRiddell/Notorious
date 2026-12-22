/**
 * @module
 * The marks a device leaves to say what it has read of a document (#943, ADR-0229):
 *
 * ```
 * docs/<id>/seen/<replica>/000001.seen   write-once marks, one writer per folder
 * ```
 *
 * A vault carries one device's chunks to another and never back, so the writer of a change cannot
 * tell whether anyone has it. A device that has just read other devices' chunks writes a mark
 * holding the document's version it reached; the writer reads the marks of the others and can
 * tell which of its changes some other device has. A mark is a small JSON file written once and
 * never changed, in a folder only its device writes, so it syncs like any chunk. A device keeps
 * its last two marks. A mark is written only when the device has read chunks it had not read
 * when it wrote its last one, and a mark is not a chunk, so reading marks writes none: two devices
 * never answer each other without end.
 */
import {
  ArgumentError,
  ArgumentOutOfRangeError,
  UnexpectedError,
} from "@notorious/validation/errors";
import { logError } from "@notorious/validation/errorReports";
import { fieldsOf, type Infer, list, number, text } from "@notorious/validation";
import { FORMAT, readFormatFile } from "./formatFile.ts";
import { ID_PATTERN } from "./ids.ts";
import { createText, isStorageError, readText, type VaultStorage } from "@notorious/storage";

/**
 * The format of a mark this build reads and writes.
 */
export const SEEN_FORMAT = 1;

/**
 * The most marks a device keeps in its folder; older ones are removed after a newer is written.
 */
export const SEEN_KEPT = 2;

/**
 * The largest mark number.
 */
export const MAX_SEEN_NUMBER = 0xffff_ffff;

/**
 * The most replicas a mark lists as read from.
 */
export const MAX_SEEN_REPLICAS = 10_000;

/**
 * The longest version a mark holds, as base64 text (about 768 KB of version bytes).
 */
export const MAX_SEEN_VERSION_TEXT = 1_048_576;

/**
 * What a mark holds.
 */
const SEEN_MARK = fieldsOf({
  format: FORMAT,
  replica: text({ pattern: ID_PATTERN, max: 26 }),
  number: number({ min: 1, max: MAX_SEEN_NUMBER, whole: true }),
  read: list(
    fieldsOf({
      replica: text({ pattern: ID_PATTERN, max: 26 }),
      chunks: number({ min: 1, max: MAX_SEEN_NUMBER, whole: true }),
    }),
    { max: MAX_SEEN_REPLICAS },
  ),
  version: text({ pattern: /^[A-Za-z0-9+/]*={0,2}$/, max: MAX_SEEN_VERSION_TEXT }),
});

/**
 * A mark as this build holds it: who wrote it, its number, how many chunks of each other replica
 * its writer had read, and the document version it reached.
 */
export interface SeenMark {
  readonly replica: string;
  readonly number: number;
  readonly read: ReadonlyMap<string, number>;
  readonly version: Uint8Array;
}

/**
 * A mark's file name, six or more digits then `.seen`.
 */
export function seenName(number: number): string {
  if (!Number.isSafeInteger(number) || number < 1 || number > MAX_SEEN_NUMBER) {
    throw new ArgumentOutOfRangeError({
      message: "a mark number is 1 to 4294967295",
      context: { argument: "number", limit: MAX_SEEN_NUMBER },
    });
  }
  return `${String(number).padStart(6, "0")}.seen`;
}

/**
 * A mark's number from its file name, or undefined when the name is not a mark's.
 */
export function readSeenName(name: string): number | undefined {
  const match = /^(\d{6,10})\.seen$/.exec(name);
  if (match === null) return undefined;
  const number = Number(match[1]);
  if (number < 1 || number > MAX_SEEN_NUMBER) return undefined;
  return String(number).padStart(6, "0") === match[1] ? number : undefined;
}

/**
 * The text of a mark.
 */
export function encodeSeen(mark: SeenMark): string {
  const read = [...mark.read].sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    .map(([replica, chunks]) => ({ replica, chunks }));
  let binary = "";
  for (const byte of mark.version) binary += String.fromCharCode(byte);
  return JSON.stringify({
    format: SEEN_FORMAT,
    replica: mark.replica,
    number: mark.number,
    read,
    version: btoa(binary),
  }) + "\n";
}

/**
 * Reads the text of a mark found at `<replica>/<number>.seen`, or null when it is damaged, made
 * by a newer build, or says it belongs elsewhere. A mark that cannot be read is skipped like any
 * file a sync has not finished carrying, and read again next time.
 */
export function decodeSeen(
  textOfMark: string,
  expected: { readonly replica: string; readonly number: number },
): SeenMark | null {
  const read = readFormatFile(textOfMark, "a seen mark", SEEN_MARK, SEEN_FORMAT);
  if (!read.ok) return null;
  const value: Infer<typeof SEEN_MARK> = read.value;
  if (value.replica !== expected.replica || value.number !== expected.number) return null;
  let version: Uint8Array;
  try {
    version = Uint8Array.from(atob(value.version), (character) => character.charCodeAt(0));
  } catch (error) {
    // A version that is not base64 is a damaged mark, skipped like the others; anything else is
    // a fault and goes on.
    if (!(error instanceof DOMException && error.name === "InvalidCharacterError")) throw error;
    return null;
  }
  const chunks = new Map<string, number>();
  for (const entry of value.read) chunks.set(entry.replica, entry.chunks);
  return { replica: value.replica, number: value.number, read: chunks, version };
}

/**
 * The folder one device writes its marks in.
 */
export function seenFolder(documentFolder: string, replica: string): string {
  return `${documentFolder}/seen/${replica}`;
}

/**
 * The numbers of the marks in one device's folder, in order; none for a replica id that is not
 * one or a folder not there.
 */
async function listSeenNumbers(
  storage: VaultStorage,
  documentFolder: string,
  replica: string,
): Promise<number[]> {
  if (!ID_PATTERN.test(replica)) return [];
  const folder = seenFolder(documentFolder, replica);
  const numbers: number[] = [];
  for (const entry of await storage.list(folder)) {
    if (entry.isFolder) continue;
    const number = readSeenName(entry.name);
    if (number !== undefined) numbers.push(number);
  }
  return numbers.sort((left, right) => left - right);
}

/**
 * A device's newest mark that can be read, or null.
 */
export async function latestSeen(
  storage: VaultStorage,
  documentFolder: string,
  replica: string,
): Promise<SeenMark | null> {
  const numbers = await listSeenNumbers(storage, documentFolder, replica);
  for (const number of numbers.reverse()) {
    try {
      const text = await readText(
        storage,
        `${seenFolder(documentFolder, replica)}/${seenName(number)}`,
      );
      const mark = decodeSeen(text, { replica, number });
      if (mark !== null) return mark;
    } catch (error) {
      // A file a sync is still carrying, or one that went: the next newest is read instead.
      if (!isStorageError(error)) throw error;
    }
  }
  return null;
}

/**
 * Writes `replica`'s next mark and removes its marks older than the last SEEN_KEPT. A removal
 * that fails is left for the next write.
 */
export async function writeSeen(
  storage: VaultStorage,
  documentFolder: string,
  replica: string,
  read: ReadonlyMap<string, number>,
  version: Uint8Array,
): Promise<SeenMark> {
  if (!ID_PATTERN.test(replica)) {
    throw new ArgumentError({
      message: "a replica id is a 26-character vault id",
      context: { argument: "replica" },
    });
  }
  const numbers = await listSeenNumbers(storage, documentFolder, replica);
  const number = (numbers.at(-1) ?? 0) + 1;
  const mark: SeenMark = { replica, number, read, version };
  await createText(
    storage,
    `${seenFolder(documentFolder, replica)}/${seenName(number)}`,
    encodeSeen(mark),
  );
  for (const old of numbers.slice(0, Math.max(0, numbers.length + 1 - SEEN_KEPT))) {
    try {
      await storage.remove(`${seenFolder(documentFolder, replica)}/${seenName(old)}`);
    } catch (error) {
      // Left for the next write: a mark a sync holds is removed then. Anything but the disk's
      // refusal is logged, since it is a fault worth knowing about.
      if (!isStorageError(error)) logError(UnexpectedError.from(error, "vault-worker"));
    }
  }
  return mark;
}

/**
 * The other devices of a document that leave marks, `own` left out, each with its newest
 * readable mark. A device that has chunks but no marks (a build before marks, or one that has
 * not opened the document since) is not counted, so a vault used on an older build never says
 * "not yet synced" for good.
 */
export async function otherDevices(
  storage: VaultStorage,
  documentFolder: string,
  own: string,
): Promise<readonly SeenMark[]> {
  const folder = `${documentFolder}/seen`;
  const marks: SeenMark[] = [];
  for (const entry of await storage.list(folder)) {
    if (!entry.isFolder || !ID_PATTERN.test(entry.name) || entry.name === own) continue;
    const mark = await latestSeen(storage, documentFolder, entry.name);
    if (mark !== null) marks.push(mark);
  }
  return marks;
}
