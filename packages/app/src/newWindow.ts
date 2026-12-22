/**
 * @module
 * Which vault New window shows (#1380): `app.nav.new_window` opens a vault in a window of its own
 * with `app.vault.open_in_window`. A vault shows in one window at a time (ADR-0271), so the vault on
 * screen here never opens a second time: New window takes the vault opened most recently on this
 * device that no window shows and that can open, and the Window menu lists each such vault. Where
 * none can, the row is dimmed and this says why.
 *
 * ```mermaid
 * flowchart LR
 *   ASK["New window, Ctrl+Shift+N, a vault's row"] --> CHOICE["newWindowChoice"]
 *   CHOICE -->|"no room for a window"| UNAVAILABLE["Dimmed: another window can't open"]
 *   CHOICE -->|"every vault is open"| ALL["Dimmed: every vault on your list is open"]
 *   CHOICE -->|"the rest cannot open"| UNREACHABLE["Dimmed: the other vaults can't open now"]
 *   CHOICE -->|"vaults to show"| OPEN["app.vault.open_in_window"]
 * ```
 */
import type { AppSnapshot, VaultRecord } from "./types.ts";
import { translate } from "./language.ts";

/**
 * The most vaults the Window menu lists, as the vault switcher lists the others.
 */
export const NEW_WINDOW_ROWS = 8;

/**
 * Why no vault can open in a new window: the host has no room for another window (or none at
 * all), every vault on the list is shown already, here or in another window, or the vaults no
 * window shows cannot be opened (a folder missing, a vault from a newer Notorious, a damaged file).
 */
export type NewWindowReason = "unavailable" | "all-open" | "unreachable";

/**
 * What New window can do now: the vaults it can show, newest first, or why it cannot.
 */
export type NewWindowChoice =
  | { readonly ready: true; readonly vaults: readonly VaultRecord[] }
  | { readonly ready: false; readonly reason: NewWindowReason };

/**
 * The parts of the app's state New window reads.
 */
export type NewWindowState = Pick<AppSnapshot, "vault" | "recent" | "windows">;

/**
 * The vaults New window can show now: those on the recent list that no window shows and whose
 * folder can open, newest first, as the core keeps the list. A window cannot open where the host
 * says so, or where an older core sends no window state at all.
 */
export function newWindowChoice(app: NewWindowState | null): NewWindowChoice {
  if (app === null || app.windows?.canOpen !== true) return { ready: false, reason: "unavailable" };
  const here = app.vault?.id ?? null;
  const elsewhere = new Set(app.windows.elsewhere);
  const shownNowhere = app.recent.filter((vault) => vault.id !== here && !elsewhere.has(vault.id));
  const vaults = shownNowhere.filter((vault) =>
    vault.status === undefined || vault.status === null
  );
  if (vaults.length > 0) return { ready: true, vaults };
  return { ready: false, reason: shownNowhere.length === 0 ? "all-open" : "unreachable" };
}

/**
 * The sentence that says why New window cannot run, in the language shown.
 */
export function newWindowReason(reason: NewWindowReason): string {
  if (reason === "unavailable") return translate("nav.window.unavailable");
  return reason === "all-open"
    ? translate("nav.window.allOpen")
    : translate("nav.window.unreachable");
}

/**
 * The vault New window shows for `vault` (an id from the recent list), or for none the newest it
 * can; a string is the sentence that says why it cannot. The id is compared with the list's own
 * ids, so a prototype word or a look-alike names nothing.
 */
export function newWindowTarget(
  app: NewWindowState | null,
  vault: string | undefined,
): VaultRecord | string {
  const choice = newWindowChoice(app);
  if (!choice.ready) return newWindowReason(choice.reason);
  if (vault === undefined) return choice.vaults[0] ?? newWindowReason("all-open");
  const found = choice.vaults.find((each) => each.id === vault);
  if (found !== undefined) return found;
  // Named, but not one New window can show: say which way it is not.
  const listed = app?.recent.find((each) => each.id === vault);
  if (listed === undefined) return translate("nav.refused.vault");
  if (listed.id === app?.vault?.id) return translate("nav.window.here", { name: listed.name });
  if ((app?.windows?.elsewhere ?? []).includes(listed.id)) {
    return translate("nav.refused.elsewhere", { name: listed.name });
  }
  return translate("nav.refused.unavailable", { name: listed.name });
}
