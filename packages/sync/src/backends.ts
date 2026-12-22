/**
 * @module
 * The backends a vault syncs to and how the sync worker opens them (#1423, ADR-0333): an
 * S3-compatible bucket or a WebDAV folder, each through its adapter package, which this file alone
 * names, so the rest of the sync worker reaches a backend only through the storage interface. It
 * also says the one host and port a backend is reached at: the shell host fences the sync worker's
 * network permission to it, and the worker's `fetch` refuses any other address on its own as well,
 * so a fault in an adapter cannot send a vault file anywhere else.
 */
import type { OpenStorage } from "@notorious/storage";
import { type Fetcher, parseRemoteEndpoint, type RemoteHooks } from "@notorious/storage/remote";
import { openS3Storage, S3_OPTIONS } from "@notorious/storage-s3";
import { openWebDavStorage, WEBDAV_OPTIONS } from "@notorious/storage-webdav";
import { type Infer, literal, object, variant } from "@notorious/validation";
import { UnauthorizedError } from "@notorious/validation/errors";

/**
 * A backend as the sync worker is given it: its kind and the settings its adapter reads.
 */
export const SYNC_BACKEND = variant("kind", [
  object({ kind: literal("s3"), options: S3_OPTIONS }),
  object({ kind: literal("webdav"), options: WEBDAV_OPTIONS }),
]);

/**
 * A backend, read.
 */
export type SyncBackend = Infer<typeof SYNC_BACKEND>;

/**
 * The address a backend's requests go to, checked by the remote fence: a bucket's endpoint, with
 * the bucket in front of its host for virtual-host addressing, or a WebDAV folder's address.
 * Throws `StorageEndpointError` for an endpoint the fence refuses.
 */
function backendUrl(backend: SyncBackend): URL {
  if (backend.kind === "webdav") {
    return parseRemoteEndpoint(backend.options.url, { allowPath: true }).url;
  }
  const url = new URL(parseRemoteEndpoint(backend.options.endpoint, { allowPath: false }).url);
  if (backend.options.addressing === "virtual-host") {
    url.hostname = `${backend.options.bucket}.${url.hostname}`;
  }
  return url;
}

/**
 * The host and port of an address, as Deno's network permission names them. A port left out is
 * the scheme's own, so a fence never holds a host with every port.
 */
function hostAndPort(url: URL): string {
  const port = url.port === "" ? (url.protocol === "https:" ? "443" : "80") : url.port;
  return `${url.hostname}:${port}`;
}

/**
 * The one host and port the sync worker may reach for `backend`: what the shell host grants its
 * network permission. Throws `StorageEndpointError` for an endpoint the fence refuses.
 */
export function backendFence(backend: SyncBackend): string {
  return hostAndPort(backendUrl(backend));
}

/**
 * True for the runtime's refusal of an address the thread's network permission does not name.
 */
function isPermissionRefusal(error: unknown): boolean {
  return error instanceof Error &&
    (error.name === "NotCapable" || error.name === "PermissionDenied");
}

/**
 * A `fetch` that reaches only `origin` (its scheme, host and port) and refuses any other address
 * before a byte is sent. The thread's own network permission is the fence underneath; its refusal
 * reads as the same `access.denied`, so a worker whose fence does not name its backend says so
 * rather than failing in a way it never should.
 */
export function fencedFetcher(origin: string, fetcher: Fetcher = fetch): Fetcher {
  const refusal = (cause?: unknown) =>
    new UnauthorizedError({
      code: "access.denied",
      message: "the sync worker may reach only its backend's host, and this one is not allowed",
      cause,
    });
  return async (url, options) => {
    if (url.origin !== origin) throw refusal();
    try {
      return await fetcher(url, options);
    } catch (error) {
      if (isPermissionRefusal(error)) throw refusal(error);
      throw error;
    }
  };
}

/**
 * Opens `backend` through its adapter with its requests fenced to its host: the settings checked,
 * then the backend's refusal to overwrite probed, before any vault file is sent.
 */
export async function openBackend(
  backend: SyncBackend,
  hooks: RemoteHooks = {},
): Promise<OpenStorage> {
  const fenced = { ...hooks, fetcher: fencedFetcher(backendUrl(backend).origin, hooks.fetcher) };
  return backend.kind === "s3"
    ? await openS3Storage(backend.options, fenced)
    : await openWebDavStorage(backend.options, fenced);
}
