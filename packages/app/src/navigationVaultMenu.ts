/**
 * @module
 * The menu the navigation panel's vault name opens (ADR-0462, ADR-0565): the vaults to show in this
 * window, Open another vault, then Open in new window,
 * Vault settings and Export vault. Each row asks the app through a handler, so the menu is plain
 * data a test reads without a screen. A vault name is text and nothing else.
 */
import { translate } from "./language.ts";
import type { PanelRow } from "./goPanelModel.ts";
import type { MenuEntry } from "./overlays.tsx";

/**
 * What the rows do.
 */
export interface VaultMenuHandlers {
  /**
   * Shows the vault with this id in this window.
   */
  readonly show: (id: string) => void;
  /**
   * Opens the Open vault dialog.
   */
  readonly openVault: () => void;
  /**
   * Shows the vault with this id in a window of its own.
   */
  readonly openInWindow: (id: string) => void;
  /**
   * Opens Settings on the vault's section.
   */
  readonly settings: () => void;
  /**
   * Opens the Export vault dialog.
   */
  readonly exportVault: () => void;
}

/**
 * The words that say why a vault row is dimmed, or null when it is not. The vault shown says it is
 * open here, a vault another window holds says so in its hint, and one that will not open names the
 * reason the launcher gives.
 */
function reasonOf(row: Extract<PanelRow, { readonly kind: "vault" }>): string | null {
  if (row.current) return translate("navPanel.openInThisWindow");
  switch (row.blocked) {
    case null:
    case "elsewhere":
      return null;
    case "missing":
      return translate("nav.vault.missing");
    case "newer":
      return translate("nav.vault.newer");
    case "older":
      return translate("nav.vault.older");
    case "damaged":
      return translate("nav.vault.damaged");
    case "locked":
      return translate("nav.vault.locked");
  }
}

/**
 * The description a row takes for its reason: none when there is no reason.
 */
function describedBy(reason: string | null): { readonly description?: string } {
  return reason === null ? {} : { description: reason };
}

/**
 * The vault menu's rows. The vault open here is checked and dimmed; a vault another window holds
 * is dimmed and says so; a vault that will not open is dimmed. Open in new window lists the vaults
 * no window shows, and appears only where a second window can open. Export vault appears only
 * where Home can write an export, as planHomeIntent decides, so the row is never a dead end.
 */
export function vaultMenuEntries(
  rows: readonly PanelRow[],
  canOpenWindow: boolean,
  canExport: boolean,
  handlers: VaultMenuHandlers,
): MenuEntry[] {
  const vaults = rows.flatMap((row) => row.kind === "vault" ? [row] : []);
  // A vault can open in a window of its own only if it is not the one shown, no window holds it
  // and it opens at all.
  const free = vaults.filter((row) => !row.current && row.blocked === null);
  const inNewWindow: MenuEntry[] = canOpenWindow && free.length > 0
    ? [{
      label: translate("navPanel.openInNewWindow"),
      icon: "arrow-up-right",
      items: free.map((row) => ({
        label: row.name,
        icon: "hard-drive",
        run: () => handlers.openInWindow(row.id),
      })),
    }]
    : [];
  // The vaults first, then the launcher, the window submenu, and the vault's own rows.
  return [
    ...vaults.map((row): MenuEntry => ({
      label: row.name,
      icon: row.current ? "check" : "hard-drive",
      ...(row.blocked === "elsewhere" ? { hint: translate("navPanel.openInAnotherWindow") } : {}),
      // A dimmed row says why, so a disabled row is never a mystery (#3688).
      ...describedBy(reasonOf(row)),
      disabled: row.current || row.blocked !== null,
      run: () => handlers.show(row.id),
    })),
    { label: translate("navPanel.openVault"), icon: "folder", run: handlers.openVault },
    ...inNewWindow,
    { label: "", separator: true },
    { label: translate("navPanel.vaultSettings"), icon: "settings", run: handlers.settings },
    ...(canExport
      ? [{ label: translate("navPanel.exportVault"), icon: "download", run: handlers.exportVault }]
      : []),
  ];
}
