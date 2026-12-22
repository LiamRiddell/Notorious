/**
 * @module
 * Whether Windows is saving power (#160, ADR-0280), so work nobody asked for, such as painting
 * previews of boards in the background, can wait. It reads `GetSystemPowerStatus` (kernel32.dll,
 * which the build already grants for the folder dialog) and decides from the status it fills in:
 * battery saver is on, or the computer runs on its battery with a fifth or less left. Where there
 * is no FFI grant, no Windows or no answer, the system is not saving power: a probe that cannot
 * look never holds work back.
 */
import { UnexpectedError } from "@notorious/validation/errors";
import { logError } from "@notorious/validation/errorReports";
import { DIALOG_LIBRARIES } from "./win32Dialog.ts";

/**
 * Bytes `GetSystemPowerStatus` fills in (`SYSTEM_POWER_STATUS`).
 */
const STATUS_BYTES = 12;

/**
 * The battery share, in percent, at or below which a computer on its battery counts as saving
 * power.
 */
export const LOW_BATTERY_PERCENT = 20;

/**
 * Whether a `SYSTEM_POWER_STATUS` says the system is saving power: the battery saver flag (byte
 * 3) is set, or the computer is off mains power (byte 0 is 0) with a known battery level (byte 2,
 * 255 for unknown) at or below LOW_BATTERY_PERCENT. A buffer of the wrong size says no.
 */
export function savesPower(status: Uint8Array): boolean {
  if (status.length < STATUS_BYTES) return false;
  const [mains = 255, , level = 255, flags = 0] = status;
  if (flags === 1) return true;
  return mains === 0 && level !== 255 && level <= LOW_BATTERY_PERCENT;
}

const KERNEL32 = {
  GetSystemPowerStatus: { parameters: ["buffer"], result: "i32" },
} as const;

let library: Deno.DynamicLibrary<typeof KERNEL32> | null | undefined;

/**
 * Whether the system is saving power now; false when that cannot be read.
 */
export function systemPowerSaving(): boolean {
  if (Deno.build.os !== "windows") return false;
  try {
    library ??= Deno.dlopen(DIALOG_LIBRARIES.kernel32, KERNEL32);
    const status = new Uint8Array(STATUS_BYTES);
    if (library.symbols.GetSystemPowerStatus(status) === 0) return false;
    return savesPower(status);
  } catch (error) {
    // No FFI grant: the probe never holds work back, and that is all it means. A library that
    // did not load is logged, and the probe answers false either way.
    if (!(error instanceof Deno.errors.NotCapable)) logError(UnexpectedError.from(error, "shell"));
    library = null;
    return false;
  }
}
