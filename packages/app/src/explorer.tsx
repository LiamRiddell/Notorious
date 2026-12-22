/**
 * @module
 * Show in File Explorer, wherever the app draws it: the launcher's row for a damaged vault,
 * Settings, Vault (its location and each skipped file), the toast after an export, and the
 * dialog when Windows refuses a vault. The core opens Explorer with the item selected, and only
 * for the open vault, a recent vault's folder or what an export wrote (app.folder.show).
 */
import { createContext, useContext } from "react";

/**
 * The label every Show in File Explorer button and menu entry uses.
 */
export const SHOW_IN_EXPLORER = "Show in File Explorer";

/**
 * Opens File Explorer with a path selected.
 */
export type ExplorerShower = (path: string) => void;

/**
 * How the page asks for File Explorer, or null where it can't be opened (off Windows, or
 * without the dialog worker's grant), so the button is not drawn at all.
 */
export const ExplorerContext = createContext<ExplorerShower | null>(null);

/**
 * The way to open File Explorer here, or null.
 */
export function useExplorer(): ExplorerShower | null {
  return useContext(ExplorerContext);
}

/**
 * The full path of a vault file from its vault-relative path, joined the way Windows writes it.
 */
export function vaultFilePath(vault: string, file: string): string {
  const relative = file.replaceAll("/", "\\").replace(/^\\+/, "");
  return relative === "" ? vault : `${vault.replace(/[\\/]+$/, "")}\\${relative}`;
}
