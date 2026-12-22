/**
 * @module
 * What a person gives to keep a vault on a WebDAV server (#1447): the address of the folder it is
 * kept in (a Nextcloud user's files folder, an Apache `mod_dav` share) and the user name and
 * password, usually an app password. They arrive from the settings and the key store as untrusted
 * values, so they are read through a schema and the address is checked by the remote fence
 * (`parseRemoteEndpoint`): https only, no credentials, query or fragment in it, no look-alike host.
 * A refusal never repeats the password.
 */
import { MAX_FILE_BYTES } from "@notorious/storage";
import {
  MAX_ENDPOINT_LENGTH,
  parseRemoteEndpoint,
  type RemoteEndpoint,
} from "@notorious/storage/remote";
import { type Infer, number, object, optional, read, text } from "@notorious/validation";
import { encodeBase64 } from "@std/encoding";

/**
 * The settings of a WebDAV folder, as they are read.
 */
export const WEBDAV_OPTIONS = object({
  /**
   * The folder the vault is kept in:
   * `https://cloud.example.com/remote.php/dav/files/alex/Notorious/`.
   */
  url: text({ max: MAX_ENDPOINT_LENGTH, min: 1 }),
  /**
   * The user name, with no colon (Basic authentication ends the name at the first one) and no
   * control characters.
   */
  username: text({ max: 256, min: 1, pattern: /^[^\p{Cc}:]+$/u }),
  password: text({ max: 1024, min: 1, pattern: /^\P{Cc}+$/u }),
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
 * The settings of a WebDAV folder.
 */
export type WebDavStorageOptions = Infer<typeof WEBDAV_OPTIONS>;

/**
 * The settings once read and checked: the folder's address and the `Authorization` header.
 */
export interface WebDavSettings {
  readonly options: WebDavStorageOptions;
  readonly endpoint: RemoteEndpoint;
  readonly authorization: string;
}

const ENCODER = new TextEncoder();

/**
 * Reads and checks the settings, throwing a `ValidationError` or a `StorageEndpointError` that
 * names the problem without repeating the password.
 */
export function readWebDavSettings(given: unknown): WebDavSettings {
  const options = read(WEBDAV_OPTIONS, given, "options");
  const endpoint = parseRemoteEndpoint(options.url, { allowPath: true });
  // Basic authentication sends the name and password as UTF-8, base64 encoded (RFC 7617).
  const credentials = encodeBase64(ENCODER.encode(`${options.username}:${options.password}`));
  return { options, endpoint, authorization: `Basic ${credentials}` };
}
