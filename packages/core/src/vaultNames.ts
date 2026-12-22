/**
 * @module
 * The rule for the name of a vault's folder, which the page asks by the same words
 * (`packages/app/src/vaultName.ts`).
 */
import { isDeviceName } from "@notorious/protocol";

/**
 * True when `name`, already trimmed, can name a vault's folder on every system: 1 to 100
 * characters, none of them a control character, a backslash or one of < > : " / | ? *, not
 * only dots, not ending in a dot (which Windows drops from a folder's name), and not a name
 * Windows keeps for a device (#799).
 */
export function isVaultName(name: string): boolean {
  const control = [...name].some((character) => (character.codePointAt(0) ?? 0) < 0x20);
  return !control && /^[^<>:"/\\|?*]{1,100}$/.test(name) && !name.endsWith(".") &&
    !isDeviceName(name);
}
