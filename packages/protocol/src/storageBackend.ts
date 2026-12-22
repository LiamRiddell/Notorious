/**
 * @module
 * The storage backends a person adds for a vault in Settings, Storage (#1424, ADR-0333): an
 * S3-compatible bucket (endpoint, region, bucket, access key and secret) or a WebDAV folder (its
 * address, user name and password). What the form sends (`ADD_STORAGE_BACKEND`), what the page is
 * shown (`STORAGE_VIEW`, with no credential and no key in it), the status each backend shows, and
 * the one host and port the sync worker may reach for each (`storageFence`, `syncNetGrant`).
 *
 * Credentials travel one way, from the form to the core in `app.storage.add`, which keeps them in
 * Windows Credential Manager under the backend's own name, never in a vault and never in the app
 * data folder. The vault's sync key, which seals every file before it leaves this computer, is
 * kept there too, under the vault's id. A backend as listed has no field that could hold either.
 *
 * ```mermaid
 * flowchart LR
 *   FORM["Add backend: kind, address, bucket, user, secret"] -->|"app.storage.add"| CORE["Core"]
 *   CORE -->|"user and secret"| MANAGER[("Credential Manager: Notorious/storage/id")]
 *   CORE -->|"sync key"| KEY[("Credential Manager: Notorious/vault/id")]
 *   CORE -->|"kind, address, region, bucket, paused"| STATE[("App state")]
 *   STATE -->|"storage in app.snapshot, no secret"| PAGE["Settings, Storage and the vault's status"]
 *   STATE -->|"syncNetGrant: host:port of each running backend"| FENCE["Sync worker's network permission"]
 * ```
 */
import { isHiddenCharacter } from "./hiddenCharacters.ts";
import { hostAndPort, MAX_ENDPOINT_LENGTH, readRemoteEndpoint } from "./remoteEndpoint.ts";
import { MAX_SECRET_LENGTH } from "./secretTarget.ts";
import { object as commandObject } from "./schema.ts";
import {
  boolean,
  type InferReadonly,
  list,
  nullable,
  object,
  oneOf,
  optional,
  text,
} from "@notorious/validation";

/**
 * The kinds of backend: an S3-compatible bucket (AWS S3, Cloudflare R2, Backblaze B2, MinIO) and
 * a WebDAV folder (Nextcloud and the like).
 */
export const STORAGE_KINDS = ["s3", "webdav"] as const;

/**
 * One kind of backend.
 */
export type StorageKind = (typeof STORAGE_KINDS)[number];

/**
 * The most backends one vault syncs to on this device.
 */
export const MAX_STORAGE_BACKENDS = 4;

/**
 * The longest reason a status gives, in characters: one sentence.
 */
export const MAX_STORAGE_REASON = 300;

/**
 * Where syncing to a backend stands: waiting (added, and not yet synced on this device), reached
 * (a test reached it and it refuses an overwrite, as the vault needs), syncing, synced, offline
 * (it could not be reached; tried again on its own), refused (it or this device said no, with the
 * reason) or paused by the person.
 */
export const STORAGE_STATES = [
  "waiting",
  "reached",
  "syncing",
  "synced",
  "offline",
  "refused",
  "paused",
] as const;

/**
 * Where syncing to a backend stands.
 */
export type StorageState = (typeof STORAGE_STATES)[number];

/**
 * A sync key as the person copies it between devices: its 32 bytes in base64url, 43 characters
 * with no padding.
 */
export const SYNC_KEY_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/**
 * The id the core makes for a backend: a ULID.
 */
export const STORAGE_BACKEND_ID = text({
  min: 26,
  max: 26,
  pattern: /^[0-9A-HJKMNP-TV-Z]{26}$/,
  description: "The backend's id, as Settings, Storage lists it",
});

// A bucket name as S3 allows one: 3 to 63 lowercase letters, digits, dots and hyphens, starting
// and ending with a letter or digit, never two dots together. The S3 adapter reads the same rule
// (packages/storage-s3/src/s3Options.ts), and refuses a name shaped like an IP address as well.
const BUCKET = /^[a-z0-9](?:[a-z0-9-]|\.(?!\.)){1,61}[a-z0-9]$/;
const ADDRESS_SHAPED = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const REGION = /^[a-z0-9-]+$/;
// What an S3 access key id and secret may hold, as the adapter reads them.
const ACCESS_KEY = /^[A-Za-z0-9._+=@-]+$/;
const PRINTABLE = /^[\x21-\x7e]+$/;
// A WebDAV user name ends at its first colon in Basic authentication, so it holds none, and
// neither it nor the password holds a control character (Unicode's Cc: U+0000 to U+001F and
// U+007F to U+009F), so both are written as the characters around them. Written without the `u`
// flag, which JSON Schema has no way to say, so the pattern reads the same in a command's schema
// as here; a character beyond U+FFFF is two units, each in the last range.
const USER_NAME = /^[\x20-\x39\x3b-\x7e -￿]+$/;
const PASSWORD = /^[\x20-\x7e -￿]+$/;

/**
 * The longest user name or access key id, in characters.
 */
export const MAX_STORAGE_USER = 256;

/**
 * The longest secret: an S3 secret is at most 256 characters and a WebDAV password at most 1,024.
 */
export const MAX_STORAGE_SECRET = 1_024;

/**
 * What `app.storage.add` takes. The fields are checked here, and that they fit the kind of
 * backend (a region and a bucket for S3, an address that names a folder for WebDAV, the shape of
 * each credential) is `storageProblem`'s, which the core and the form both ask. No refusal
 * repeats a credential.
 */
export const ADD_STORAGE_BACKEND = commandObject({
  kind: oneOf(STORAGE_KINDS, "The kind of backend: s3 for an S3-compatible bucket, webdav"),
  endpoint: text({
    min: 1,
    max: MAX_ENDPOINT_LENGTH,
    description: "The bucket's endpoint (a host alone) or the WebDAV folder's address, https",
  }),
  region: optional(text({ min: 1, max: 64, pattern: REGION, description: "The S3 region" })),
  bucket: optional(text({ min: 3, max: 63, pattern: BUCKET, description: "The S3 bucket" })),
  user: text({
    min: 1,
    max: MAX_STORAGE_USER,
    pattern: USER_NAME,
    description: "The S3 access key id, or the WebDAV user name",
  }),
  secret: text({
    min: 1,
    max: MAX_STORAGE_SECRET,
    pattern: PASSWORD,
    description: "The S3 secret access key, or the WebDAV password. Kept in Windows Credential " +
      "Manager; never shown again",
  }),
  syncKey: optional(text({
    min: 43,
    max: 43,
    pattern: SYNC_KEY_PATTERN,
    description: "The vault's sync key from another device, so both seal files alike",
  })),
});

/**
 * What `app.storage.add` takes.
 */
export type AddStorageBackend = InferReadonly<typeof ADD_STORAGE_BACKEND>;

/**
 * True when the text holds a character a person cannot see.
 */
function hasUnseen(value: string): boolean {
  return Array.from(value).some((character) => isHiddenCharacter(character.codePointAt(0) ?? 0));
}

/**
 * A clause made a sentence: its first letter capitalized and a full stop at its end.
 */
function sentence(clause: string): string {
  const trimmed = clause.trim();
  return `${trimmed.charAt(0).toUpperCase()}${trimmed.slice(1)}${trimmed.endsWith(".") ? "" : "."}`;
}

/**
 * Why the credentials of a backend of `kind` cannot be kept, or null when they can.
 */
function credentialProblem(kind: StorageKind, user: string, secret: string): string | null {
  if (kind === "s3") {
    if (user.length > MAX_STORAGE_USER || !ACCESS_KEY.test(user)) {
      return "The access key holds a character access keys never hold. Copy it again.";
    }
    if (secret.length > 256 || !PRINTABLE.test(secret)) {
      return "The secret holds a space or a character secrets never hold. Copy it again.";
    }
  } else {
    if (user.length > MAX_STORAGE_USER || !USER_NAME.test(user) || hasUnseen(user)) {
      return "The user name holds a colon or a character you cannot see.";
    }
    if (secret.length > MAX_STORAGE_SECRET || !PASSWORD.test(secret)) {
      return "The password holds a line break or a character you cannot see.";
    }
  }
  if (storageCredentials(user, secret).length > MAX_SECRET_LENGTH) {
    return "The user name and password together are too long to keep.";
  }
  return null;
}

/**
 * Why the S3 region and bucket cannot be used, or null when they can.
 */
function bucketProblem(region: string | undefined, bucket: string | undefined): string | null {
  if (region === undefined || !REGION.test(region) || region.length > 64) {
    return "Give the bucket's region: lowercase letters, digits and hyphens, such as us-east-1.";
  }
  if (bucket === undefined || !BUCKET.test(bucket) || ADDRESS_SHAPED.test(bucket)) {
    return "Give the bucket's name: 3 to 63 lowercase letters, digits, dots and hyphens.";
  }
  return null;
}

/**
 * Why a backend as given cannot be added, or null when it can: its address, its bucket and its
 * credentials must fit its kind. The reason never holds a credential or the address.
 */
export function storageProblem(input: {
  readonly kind: string;
  readonly endpoint: string;
  readonly region?: string;
  readonly bucket?: string;
  readonly user: string;
  readonly secret: string;
  readonly syncKey?: string;
}): string | null {
  const kind = STORAGE_KINDS.find((known) => known === input.kind);
  if (kind === undefined) return "That kind of storage is not known.";
  const endpoint = readRemoteEndpoint(input.endpoint, { allowPath: kind === "webdav" });
  if ("problem" in endpoint) return sentence(endpoint.message);
  if (kind === "s3") {
    const bucket = bucketProblem(input.region, input.bucket);
    if (bucket !== null) return bucket;
  }
  const credentials = credentialProblem(kind, input.user, input.secret);
  if (credentials !== null) return credentials;
  if (input.syncKey !== undefined && !SYNC_KEY_PATTERN.test(input.syncKey)) {
    return "The sync key is 43 letters, digits, hyphens and underscores. Copy it again.";
  }
  return null;
}

/**
 * The credentials of a backend as one secret: its user (access key id or user name) and its
 * secret (secret access key or password), as JSON.
 */
export function storageCredentials(user: string, secret: string): string {
  return JSON.stringify({ user, secret });
}

/**
 * The credentials of a backend as kept, read back: the user and secret, or null for a value that
 * is not their shape (written by another program, or damaged).
 */
export const STORAGE_CREDENTIALS = object({
  user: text({ min: 1, max: MAX_STORAGE_USER, pattern: USER_NAME }),
  secret: text({ min: 1, max: MAX_STORAGE_SECRET, pattern: PASSWORD }),
});

/**
 * Where syncing to a backend stands, with the reason in one sentence where it is offline or
 * refused, and when that was learned (an ISO time), or null before anything was.
 */
export const STORAGE_STATUS = object({
  state: oneOf(STORAGE_STATES, "Where syncing stands"),
  reason: nullable(text({ max: MAX_STORAGE_REASON })),
  at: nullable(text({ max: 40 })),
});

/**
 * Where syncing to a backend stands.
 */
export type StorageStatus = InferReadonly<typeof STORAGE_STATUS>;

/**
 * A backend as listed: where it is and how it stands. No credential and no key, ever.
 */
export const STORAGE_BACKEND_VIEW = object({
  id: STORAGE_BACKEND_ID,
  kind: oneOf(STORAGE_KINDS),
  endpoint: text({ max: MAX_ENDPOINT_LENGTH }),
  region: nullable(text({ max: 64 })),
  bucket: nullable(text({ max: 63 })),
  paused: boolean(),
  status: STORAGE_STATUS,
});

/**
 * A backend as listed.
 */
export type StorageBackendView = InferReadonly<typeof STORAGE_BACKEND_VIEW>;

/**
 * The open vault's storage, as the app snapshot carries it: whether backends can be kept on this
 * computer at all (Credential Manager can be reached), whether a sync key is kept for the vault,
 * and its backends.
 */
export const STORAGE_VIEW = object({
  available: boolean(),
  keyKept: boolean(),
  backends: list(STORAGE_BACKEND_VIEW, { max: MAX_STORAGE_BACKENDS }),
});

/**
 * The open vault's storage, as the app snapshot carries it.
 */
export type StorageView = InferReadonly<typeof STORAGE_VIEW>;

/**
 * What `app.storage.key.show` answers: the vault's sync key, for the person to copy to another
 * device. It is the person's alone and is never an MCP tool.
 */
export const STORAGE_KEY_ANSWER = object({
  key: text({ min: 43, max: 43, pattern: SYNC_KEY_PATTERN }),
});

/**
 * The one host and port the sync worker may reach for a backend, as Deno's network permission
 * names it (`host:port`), or null for an endpoint that is not one a backend may be. A bucket is
 * named in the request's path, so the fence is the endpoint's own host.
 */
export function storageFence(kind: StorageKind, endpoint: string): string | null {
  const read = readRemoteEndpoint(endpoint, { allowPath: kind === "webdav" });
  return "problem" in read ? null : hostAndPort(read.url);
}

/**
 * The sync worker's network permission for a vault: the host and port of each backend the person
 * added and has not paused, each once and in order, and nothing else. A backend whose address is
 * not one adds nothing, so a damaged setting can never widen the grant.
 */
export function syncNetGrant(
  backends: readonly {
    readonly kind: StorageKind;
    readonly endpoint: string;
    readonly paused: boolean;
  }[],
): readonly string[] {
  const fences = backends
    .filter((backend) => !backend.paused)
    .map((backend) => storageFence(backend.kind, backend.endpoint))
    .filter((fence) => fence !== null);
  return [...new Set(fences)].sort();
}

/**
 * What the shell host is given to test a backend (`storage.probe`): its kind, address, region and
 * bucket, and its credentials, which travel no further than the probe worker.
 */
export const STORAGE_PROBE = object({
  kind: oneOf(STORAGE_KINDS),
  endpoint: text({ min: 1, max: MAX_ENDPOINT_LENGTH }),
  region: nullable(text({ min: 1, max: 64, pattern: REGION })),
  bucket: nullable(text({ min: 3, max: 63, pattern: BUCKET })),
  user: text({ min: 1, max: MAX_STORAGE_USER, pattern: USER_NAME }),
  secret: text({ min: 1, max: MAX_STORAGE_SECRET, pattern: PASSWORD }),
});

/**
 * A backend to test, read.
 */
export type StorageProbe = InferReadonly<typeof STORAGE_PROBE>;

/**
 * How a test went: reached, and refusing to overwrite a file as the vault needs; or offline or
 * refused, with the reason in one sentence. The reason never holds a credential.
 */
export const STORAGE_PROBE_OUTCOME = object({
  ok: boolean(),
  state: nullable(oneOf(["offline", "refused"])),
  reason: nullable(text({ max: MAX_STORAGE_REASON })),
});

/**
 * How a test went.
 */
export type StorageProbeOutcome = InferReadonly<typeof STORAGE_PROBE_OUTCOME>;

/**
 * How long the core waits for a test: the worker's start, the backend's two probe writes and
 * the backend's own deadline, with room for a slow start on a busy computer.
 */
export const STORAGE_PROBE_TIMEOUT_MS = 90_000;
