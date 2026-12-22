/**
 * @module
 * @notorious/storage-webdav: the WebDAV adapter of the storage interface (#1447, ADR-0333), for a
 * vault kept in a folder on Nextcloud, ownCloud, Apache `mod_dav` or another WebDAV server. It
 * reaches the server through `fetch` alone and answers only `OpenStorage`, so whatever opens it
 * reaches the folder through the storage interface. See README.md for its job and what it may
 * depend on.
 */

/**
 * The package name, used in diagnostics.
 */
export const PACKAGE_NAME = "@notorious/storage-webdav";

export { openWebDavStorage } from "./src/webDavStorage.ts";
export { WEBDAV_OPTIONS, type WebDavStorageOptions } from "./src/webDavOptions.ts";
