/**
 * @module
 * The names Windows keeps for its devices, checked in one place for every name that becomes a
 * file or folder: export file names, the export worker's paths, vault paths and vault names
 * (#799). Windows opens such a name as the device, not a file: `COM¹.md` is a serial port. It
 * reads only the part of a name before its first dot, without the spaces at the end of that
 * part, so `CON.md`, `con.tar.gz` and `CON .md` are all the console.
 */

/**
 * The device names, without case: the console, printer, auxiliary and null devices, the
 * console's input and output, and serial and parallel ports 0 to 9 and ¹ to ³ (Windows reads the
 * superscript digits as ports too).
 */
const DEVICE_NAMES = /^(?:con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³])$/i;

/**
 * True when Windows would read `name` as one of its devices: the part before its first dot,
 * less the spaces at its end, is a device name.
 */
export function isDeviceName(name: string): boolean {
  const dot = name.indexOf(".");
  let end = dot === -1 ? name.length : dot;
  // Counted back by hand: a pattern for trailing spaces is quadratic on a long run of them.
  while (end > 0 && name.charCodeAt(end - 1) === 0x20) end--;
  // No device name is longer than seven characters, so a longer part is never one.
  return end <= 7 && DEVICE_NAMES.test(name.slice(0, end));
}
