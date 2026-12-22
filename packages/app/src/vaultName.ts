/**
 * @module
 * The vault form's two fields and where a refusal belongs (#465). Onboarding's step 2 and the
 * launcher's Create a vault both ask for a name and a location; a problem with the name shows
 * under Name and a problem with the folder under Location. The name is checked here before the
 * core is asked, by the same rule the core keeps (`isVaultName` in `@notorious/core`), so a
 * refused name never reaches it and never shows under the wrong field.
 */
import { isDeviceName } from "@notorious/protocol";
import { BridgeError } from "./bridge.ts";

/**
 * The longest vault name, in UTF-16 code units as the core counts them.
 */
export const MAX_VAULT_NAME = 100;

/**
 * The characters no vault name may hold, since Windows refuses them in a folder's name.
 */
const FORBIDDEN = /[<>:"/\\|?*]/;

/**
 * Why `name` cannot name a vault's folder, in the words the form shows, or null when it can.
 * The name is trimmed first, as the core trims it.
 */
export function vaultNameProblem(name: string): string | null {
  const clean = name.trim();
  if (clean === "") return "Give the vault a name";
  if (clean.length > MAX_VAULT_NAME) {
    return `Names are at most ${MAX_VAULT_NAME} characters`;
  }
  const control = [...clean].some((character) => (character.codePointAt(0) ?? 0) < 0x20);
  if (control || FORBIDDEN.test(clean)) return "Names can't contain \\ / : * ? \" < > |";
  if (/^\.+$/.test(clean)) return "A name can't be only dots";
  if (clean.endsWith(".")) return "A name can't end with a dot";
  if (isDeviceName(clean)) return `Windows keeps ${clean.split(".")[0]?.trim()} for itself`;
  return null;
}

/**
 * Which field a failure to make a vault belongs under. A refusal that names a folder problem
 * (`inside_vault`, `cant_write`) is the location's; the core's own name refusal, which the
 * check above normally catches first, is the name's; anything else is about the folder.
 */
export function failureField(failure: unknown): "name" | "location" {
  if (!(failure instanceof Error)) return "location";
  if (failure instanceof BridgeError && failure.problem !== undefined) return "location";
  return /^a vault name\b/i.test(failure.message) ? "name" : "location";
}
