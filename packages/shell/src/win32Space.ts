/**
 * @module
 * How much free space the drive under a folder has (#1381), so an export that will not fit is
 * refused before it writes anything. It asks `GetDiskFreeSpaceExW` (kernel32.dll, which the build
 * already grants the dialog worker for the folder dialog, ADR-0010), so no new permission is
 * needed. The answer is the space this person may use, which a disk quota can make less than the
 * drive's own free space. Where there is no FFI grant, no Windows, or Windows does not answer (a
 * network share that is gone, a drive that was removed), the free space is not known: null, and
 * the export goes on, refused by the disk itself if it fills.
 *
 * ```mermaid
 * flowchart LR
 *   CORE["Core: how much space is free?"] -->|"dialog.space"| HOST["Shell host"]
 *   HOST -->|"dialog.space"| WORKER["Dialog worker<br/>kernel32.dll"]
 *   WORKER -->|"GetDiskFreeSpaceExW"| WINDOWS["Windows"]
 *   WINDOWS -->|"bytes, or no answer"| WORKER
 * ```
 */
import { UnexpectedError } from "@notorious/validation/errors";
import { logError } from "@notorious/validation/errorReports";
import { DIALOG_LIBRARIES, wideString } from "./win32Dialog.ts";

/**
 * Bytes in each of the three counts `GetDiskFreeSpaceExW` fills in (`ULARGE_INTEGER`).
 */
const COUNT_BYTES = 8;

/**
 * An absolute Windows folder: a drive letter, or a network share's double backslash.
 */
const ABSOLUTE_FOLDER = /^(?:[A-Za-z]:[\\/]|\\\\[^\\/?*:<>|"]+[\\/][^\\/?*:<>|"]+)/;

/**
 * The folder as `GetDiskFreeSpaceExW` takes it: backslashes only, ending in one, since a network
 * share's name must; null for a path that is not an absolute Windows folder, holds a control
 * character or a wildcard, or climbs out with `..`.
 */
export function spaceQueryPath(folder: string): string | null {
  if (folder.length === 0 || folder.length > 4_096 || !ABSOLUTE_FOLDER.test(folder)) return null;
  if ([...folder].some((character) => (character.codePointAt(0) ?? 0) < 0x20)) return null;
  if (/[*?"<>|]/.test(folder)) return null;
  const path = folder.replaceAll("/", "\\");
  if (path.split("\\").includes("..")) return null;
  return path.endsWith("\\") ? path : `${path}\\`;
}

/**
 * A `ULARGE_INTEGER` count as a number of bytes: little endian, all 64 bits, so a drive past
 * 4 GB reads whole; a count past 2^53 (8 PB) is held at Number.MAX_SAFE_INTEGER, and a buffer
 * of the wrong size answers null.
 */
export function readByteCount(count: Uint8Array): number | null {
  if (count.byteLength !== COUNT_BYTES) return null;
  const value = new DataView(count.buffer, count.byteOffset, COUNT_BYTES).getBigUint64(0, true);
  return value > BigInt(Number.MAX_SAFE_INTEGER) ? Number.MAX_SAFE_INTEGER : Number(value);
}

const KERNEL32 = {
  GetDiskFreeSpaceExW: { parameters: ["buffer", "buffer", "buffer", "buffer"], result: "i32" },
} as const;

let library: Deno.DynamicLibrary<typeof KERNEL32> | null | undefined;

/**
 * The library, loaded on first use; null off Windows or without the grant, and why it did not
 * load is logged unless it was the missing grant.
 */
function kernel32(): Deno.DynamicLibrary<typeof KERNEL32> | null {
  if (library !== undefined) return library;
  try {
    library = Deno.dlopen(DIALOG_LIBRARIES.kernel32, KERNEL32);
  } catch (error) {
    // No FFI grant means only that the space cannot be asked here; any other failure to load a
    // system library is logged, and the space is unknown either way.
    if (!(error instanceof Deno.errors.NotCapable)) logError(UnexpectedError.from(error, "shell"));
    library = null;
  }
  return library;
}

/**
 * The bytes this person may still write on the drive that holds `folder`, or null when that
 * cannot be known: not Windows, no FFI grant, a path that is not an absolute folder, or a drive
 * Windows cannot answer for.
 */
export function driveFreeSpace(folder: string): number | null {
  if (Deno.build.os !== "windows") return null;
  const path = spaceQueryPath(folder);
  if (path === null) return null;
  const calls = kernel32();
  if (calls === null) return null;
  const available = new Uint8Array(COUNT_BYTES);
  const total = new Uint8Array(COUNT_BYTES);
  const free = new Uint8Array(COUNT_BYTES);
  // Zero is Windows' failure: the drive is gone, the share unreachable, or access refused.
  const answered = calls.symbols.GetDiskFreeSpaceExW(wideString(path), available, total, free);
  return answered === 0 ? null : readByteCount(available);
}
