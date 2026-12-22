/**
 * @module
 * A path under a person's home folder written with `~`, so no message, banner or crash report names
 * the account. In a file of its own because the board's messages are in the page's first script and
 * the crash screen's words are in its second.
 */

// A Windows home folder (C:\Users\name or C:/Users/name, the name may hold spaces) and a macOS or
// Linux one.
const WINDOWS_HOME = /[a-z]:[\\/]+users[\\/]+[^\\/:"'()<>\r\n]+/gi;
const POSIX_HOME = /(?<![\w.-])\/(?:Users|home)\/[^/\s:"'()<>]+/g;

/**
 * `text` with paths under any home folder shortened to `~`, so a report names no person.
 */
export function shortenHome(text: string): string {
  return text.replace(WINDOWS_HOME, "~").replace(POSIX_HOME, "~");
}
