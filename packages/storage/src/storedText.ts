/**
 * @module
 * Small helpers over the four storage operations that every caller would otherwise write again:
 * a text file read and created as UTF-8, and whether a file is there. They are not operations of
 * their own, so an adapter never has to provide them.
 */
import type { VaultStorage } from "./storage.ts";
import { parseVaultPath } from "./vaultPath.ts";

// A byte order mark is kept as the text's first character, as the disk's own text read keeps it,
// so text reads back exactly as it was written.
const DECODER = new TextDecoder("utf-8", { ignoreBOM: true });
const ENCODER = new TextEncoder();

/**
 * Reads a file as UTF-8 text; see `VaultStorage.read`.
 */
export async function readText(storage: VaultStorage, path: string): Promise<string> {
  return DECODER.decode(await storage.read(path));
}

/**
 * Creates a file holding `text` as UTF-8, once; see `VaultStorage.create`.
 */
export async function createText(storage: VaultStorage, path: string, text: string): Promise<void> {
  await storage.create(path, ENCODER.encode(text));
}

/**
 * True when a file (never a folder) is at `path`, looked up in its folder's listing, so it costs
 * one list and reads nothing.
 */
export async function hasFile(storage: VaultStorage, path: string): Promise<boolean> {
  const segments = parseVaultPath(path);
  const name = segments.pop();
  const entries = await storage.list(segments.join("/"));
  return entries.some((entry) => entry.name === name && !entry.isFolder);
}
