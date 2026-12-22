/**
 * @module
 * What a person gives to keep a vault in an S3-compatible bucket (#1447): the endpoint, region,
 * bucket, an optional folder inside it, and the access key. They arrive from the settings and the
 * key store as untrusted values, so they are read through a schema, the endpoint is checked by the
 * remote fence (`parseRemoteEndpoint`), and the folder by the vault path rules. A refusal never
 * repeats the secret.
 */
import { MAX_FILE_BYTES, parseFolderPath } from "@notorious/storage";
import {
  MAX_ENDPOINT_LENGTH,
  parseRemoteEndpoint,
  type RemoteEndpoint,
} from "@notorious/storage/remote";
import { type Infer, number, object, oneOf, optional, read, text } from "@notorious/validation";
import { ArgumentError } from "@notorious/validation/errors";

// Printable ASCII with no space: what an access key, a secret or a session token may hold.
const PRINTABLE = /^[\x21-\x7e]+$/;

// A bucket name as S3 allows one: 3 to 63 lowercase letters, digits, dots and hyphens, starting
// and ending with a letter or digit, never two dots together and never shaped like an address.
const BUCKET = /^[a-z0-9](?:[a-z0-9-]|\.(?!\.)){1,61}[a-z0-9]$/;
const ADDRESS_SHAPED = /^\d{1,3}(?:\.\d{1,3}){3}$/;

/**
 * The settings of an S3-compatible bucket, as they are read.
 */
export const S3_OPTIONS = object({
  /**
   * The provider's endpoint, a host alone: `https://s3.eu-west-1.amazonaws.com`,
   * `https://<account>.r2.cloudflarestorage.com`, `https://s3.us-west-004.backblazeb2.com`, or a
   * MinIO on this machine over `http://127.0.0.1:9000`.
   */
  endpoint: text({ max: MAX_ENDPOINT_LENGTH, min: 1 }),
  /**
   * The region the request is signed for: `us-east-1`, or `auto` for R2.
   */
  region: text({ max: 64, min: 1, pattern: /^[a-z0-9-]+$/ }),
  bucket: text({ max: 63, min: 3, pattern: BUCKET }),
  /**
   * A folder inside the bucket the vault is kept in, as a vault path; the bucket's root when
   * left out.
   */
  folder: optional(text({ max: 512 })),
  accessKeyId: text({ max: 256, min: 1, pattern: /^[A-Za-z0-9._+=@-]+$/ }),
  secretAccessKey: text({ max: 256, min: 1, pattern: PRINTABLE }),
  sessionToken: optional(text({ max: 8192, min: 1, pattern: PRINTABLE })),
  /**
   * How a bucket is named in a request: in the path (`/bucket/key`, which every provider takes
   * and the default) or as part of the host (`bucket.host/key`).
   */
  addressing: optional(oneOf(["path", "virtual-host"])),
  /**
   * The largest file stored or read, in bytes; `MAX_FILE_BYTES` when left out.
   */
  maxFileBytes: optional(number({ min: 0, max: MAX_FILE_BYTES, whole: true })),
  /**
   * How long the server has to answer, in milliseconds; `REMOTE_TIMEOUT_MS` when left out.
   */
  timeoutMs: optional(number({ min: 1, max: 600_000, whole: true })),
});

/**
 * The settings of an S3-compatible bucket.
 */
export type S3StorageOptions = Infer<typeof S3_OPTIONS>;

/**
 * The settings once read and checked: the endpoint parsed and the folder split into segments.
 */
export interface S3Settings {
  readonly options: S3StorageOptions;
  readonly endpoint: RemoteEndpoint;
  readonly folder: readonly string[];
}

/**
 * Reads and checks the settings, throwing a `ValidationError`, a `StorageEndpointError` or a
 * `VaultPathError` that names the problem without repeating a secret.
 */
export function readS3Settings(given: unknown): S3Settings {
  const options = read(S3_OPTIONS, given, "options");
  if (ADDRESS_SHAPED.test(options.bucket)) {
    throw new ArgumentError({
      message: "a bucket name is never shaped like an IP address",
      context: { argument: "bucket" },
    });
  }
  const endpoint = parseRemoteEndpoint(options.endpoint, { allowPath: false });
  const folder = parseFolderPath(options.folder ?? "");
  return { options, endpoint, folder };
}
