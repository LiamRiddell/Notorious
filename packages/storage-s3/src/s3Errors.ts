/**
 * @module
 * What an S3-compatible server's refusal means for a vault (#1447). S3 answers a failure with a
 * status and, except for `HEAD`, an XML body naming a code (`NoSuchKey`, `NoSuchBucket`,
 * `AccessDenied`, `RequestTimeTooSkewed`); the body is read through a schema, and the failure is
 * turned into the storage errors the vault reads the same from every backend. A bucket that is
 * gone stops the vault as moved, a refusal of the key reads as denied, a full bucket (MinIO's
 * `XMinioStorageFull`, Backblaze's storage cap, any `507`) as full, and the rest as failed, in the
 * server's own words, cut short and with nothing but printable text kept.
 */
import { StorageFailedError, VaultFenceError } from "@notorious/storage";
import { childNamed, readXml, type RemoteAnswer } from "@notorious/storage/remote";
import { check, type Infer, object, optional, text } from "@notorious/validation";
import { FormatError, ignoreExpected } from "@notorious/validation/errors";

/**
 * A refusal's code and words, as the schema reads them.
 */
export const S3_REFUSAL = object({
  code: text({ max: 128 }),
  message: text({ max: 512 }),
  /**
   * The server's clock, which a `RequestTimeTooSkewed` refusal names.
   */
  serverTime: optional(text({ max: 64 })),
});

/**
 * A refusal's code and words.
 */
export type S3Refusal = Infer<typeof S3_REFUSAL>;

const NO_REFUSAL: S3Refusal = { code: "", message: "" };

/**
 * Codes that mean the bucket or the account has no room left.
 */
const FULL_CODES: ReadonlySet<string> = new Set([
  "XMinioStorageFull",
  "QuotaExceeded",
  "StorageQuotaExceeded",
  "InsufficientStorage",
]);

/**
 * Codes that mean the key or the signature was refused.
 */
const DENIED_CODES: ReadonlySet<string> = new Set([
  "AccessDenied",
  "AllAccessDisabled",
  "InvalidAccessKeyId",
  "SignatureDoesNotMatch",
  "ExpiredToken",
  "InvalidToken",
  "AccountProblem",
]);

const DECODER = new TextDecoder("utf-8", { fatal: true });

/**
 * The code and words of a refusal's body, or empty ones for a body that is not S3's error XML
 * (a proxy's page, nothing at all).
 */
export function readRefusal(body: Uint8Array): S3Refusal {
  if (body.byteLength === 0) return NO_REFUSAL;
  try {
    const root = readXml(DECODER.decode(body));
    const serverTime = childNamed(root, root.namespace, "ServerTime")?.text;
    const read = check(S3_REFUSAL, {
      code: childNamed(root, root.namespace, "Code")?.text ?? "",
      message: childNamed(root, root.namespace, "Message")?.text ?? "",
      ...(serverTime === undefined ? {} : { serverTime }),
    });
    return read.ok && root.name === "Error" ? read.value : NO_REFUSAL;
  } catch (error) {
    // A body that is not UTF-8 or not XML is a refusal with no code; its status still speaks.
    ignoreExpected(error, TypeError, FormatError);
    return NO_REFUSAL;
  }
}

/**
 * The server's words, kept to printable text and cut short, for the log.
 */
function wordsOf(refusal: S3Refusal, status: number): string {
  const words = refusal.message.replaceAll(/[^\x20-\x7e]/g, " ").trim().slice(0, 200);
  const code = refusal.code.replaceAll(/[^A-Za-z0-9.]/g, "");
  return `the bucket answered ${status}${code === "" ? "" : ` ${code}`}` +
    (words === "" ? "" : `: ${words}`);
}

/**
 * True when the refusal says the bucket is gone.
 */
export function isBucketGone(answer: RemoteAnswer, refusal: S3Refusal): boolean {
  return answer.status === 404 && refusal.code === "NoSuchBucket";
}

/**
 * The storage error an answer that is not a success stands for. See the module.
 */
export function failureOf(
  answer: RemoteAnswer,
  refusal = readRefusal(answer.body),
): VaultFenceError | StorageFailedError {
  const words = wordsOf(refusal, answer.status);
  if (isBucketGone(answer, refusal)) {
    return new VaultFenceError("vault_moved", `the bucket is gone (${words})`);
  }
  if (
    answer.status === 507 || FULL_CODES.has(refusal.code) ||
    /storage cap exceeded|quota/i.test(refusal.message)
  ) {
    return new StorageFailedError("full", words);
  }
  if (answer.status === 401 || answer.status === 403 || DENIED_CODES.has(refusal.code)) {
    return new StorageFailedError("denied", words);
  }
  return new StorageFailedError("failed", words);
}

/**
 * How far the server's clock is ahead of this machine's, in milliseconds, from a refusal that
 * the request's time was too far off: its `ServerTime`, or else its `Date` header. Null when the
 * answer names no time.
 */
export function clockOffset(answer: RemoteAnswer, refusal: S3Refusal, now: number): number | null {
  const named = refusal.serverTime ?? answer.headers.get("date");
  if (named === null) return null;
  const serverTime = Date.parse(named);
  return Number.isFinite(serverTime) ? serverTime - now : null;
}
