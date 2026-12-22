/**
 * @module
 * What the disk raised, as the storage errors every adapter throws (#1422, ADR-0333). Deno names
 * most failures with one of `Deno.errors`, and an operating system error it has no class for
 * arrives as a plain `Error` with the system's message; both become a storage error here, so the
 * vault never reads a Deno class and a full disk or a refused folder still says what it is.
 */
import { isExpected, NotoriousError } from "@notorious/validation/errors";
import { StorageExistsError, StorageFailedError, StorageMissingError } from "@notorious/storage";

/**
 * A disk out of room, in the words Windows, Linux and macOS use, or their error numbers.
 */
const FULL_DISK = /no space|disk full|not enough space|os error (?:112|28)\b/i;

/**
 * True when `error` is what the disk raised: one of `Deno.errors`, or a plain `Error`, which is
 * how Deno passes on a system error it has no class for. A `TypeError` or any other built-in
 * class is a fault in the code and is never taken for one.
 */
export function isDiskError(error: unknown): error is Error {
  if (isExpected(error, Object.values(Deno.errors))) return error instanceof Error;
  return error instanceof Error && Object.getPrototypeOf(error) === Error.prototype;
}

/**
 * The storage error for what the disk raised while working on `path`: a file not there, one
 * already there, a full disk, access refused, or any other failure of the disk. An error that is
 * already a NotoriousError (the fence's, the path check's) and a fault in the code pass through
 * unchanged.
 */
export function storageFailure(error: unknown, path: string): unknown {
  if (error instanceof NotoriousError || !isDiskError(error)) return error;
  if (error instanceof Deno.errors.NotFound || error instanceof Deno.errors.NotADirectory) {
    return new StorageMissingError(path, { cause: error });
  }
  if (error instanceof Deno.errors.AlreadyExists) {
    return new StorageExistsError(path, { cause: error });
  }
  if (FULL_DISK.test(error.message)) {
    return new StorageFailedError("full", error.message, { cause: error });
  }
  if (error instanceof Deno.errors.PermissionDenied || error instanceof Deno.errors.NotCapable) {
    return new StorageFailedError("denied", error.message, { cause: error });
  }
  return new StorageFailedError("failed", error.message, { cause: error });
}
