/**
 * @module
 * What a Code Mode child process holds, asked and taken away (ADR-0490). The child asks Deno for
 * the state of each permission and tells the loader, which refuses a child that reports any
 * granted; and a child that was started with permissions (the packaged app, which carries the
 * app's own) takes them all away before it reads anything.
 */

/**
 * The permissions the fence check asks about.
 */
export const PERMISSION_NAMES = [
  "read",
  "write",
  "net",
  "env",
  "run",
  "ffi",
  "sys",
  "import",
] as const;

/**
 * Each permission's state, asked before `Deno` is deleted.
 */
export function permissionStates(): Record<string, string> {
  const states: Record<string, string> = {};
  for (const name of PERMISSION_NAMES) states[name] = Deno.permissions.querySync({ name }).state;
  return states;
}

/**
 * Takes away every permission the process was started with, so a process that holds some (the
 * packaged app starts itself with the app's own) holds none before it reads a script. Reading
 * the states afterwards is how the loader checks it worked.
 */
export function revokeAllPermissions(): void {
  for (const name of PERMISSION_NAMES) Deno.permissions.revokeSync({ name });
}
