/**
 * @module
 * Where vaults live: the default place a new vault goes, the folder above a vault, and a
 * folder's path as the operating system resolves it, which the vault worker's fence is named by.
 */
import { basename, dirname, join } from "@std/path";

/**
 * Where a new vault goes unless the person picks another place: `Documents\Notorious` in the
 * person's home folder (docs/product/app-flows.md, section 2).
 */
export function defaultVaultLocation(home: string): string {
  return join(home, "Documents", "Notorious");
}

/**
 * The folder above a vault, for showing where it lives.
 */
export function vaultLocation(path: string): string {
  return dirname(path);
}

/**
 * A folder's path as the operating system resolves it (long names, links followed), so the
 * vault worker's fence names the same path its own checks resolve to. A folder that does
 * not exist yet is resolved through its parent.
 */
export async function canonicalFolder(path: string): Promise<string> {
  try {
    return await Deno.realPath(path);
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
    return join(await Deno.realPath(dirname(path)), basename(path));
  }
}
