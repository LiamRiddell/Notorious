/**
 * @module
 * The permissions the core worker runs with (ADR-0490): read and write (it fences each vault
 * worker it starts, and a worker can grant only what it holds), the network on this computer for
 * the agent endpoint, the two environment variables Solve's workers read, the two a Code Mode child
 * needs to start on Windows, permission to start one program and no other, code from JSR for a run
 * from source, and nothing else.
 *
 * The one program is the executable this process was started from, by its full path: Code Mode
 * runs each agent script in a child process of it that holds no permission, so a script that
 * wedges or crashes can only ever end that process. The shell host holds `--allow-run` as the
 * packaged app is built, since the folder it is installed in is not known then; the core is
 * handed the exact path here, and no thread the core starts is handed any.
 */
import { SOLVE_ENVIRONMENT } from "@notorious/core";
import { logFailure } from "@notorious/validation/errorReports";

/**
 * The executable this process runs, or null when it cannot be read: the core then holds no
 * permission to run anything, and Code Mode answers that it cannot start an isolate.
 */
export function hostExecutable(): string | null {
  try {
    return Deno.execPath();
  } catch (unreadable) {
    // Without its path the run cannot name the one program it may start; why is logged.
    logFailure(unreadable);
    return null;
  }
}

/**
 * The permissions the core worker runs with; `executable` is the one program it may run, this
 * process's own unless a test gives another.
 */
export function corePermissions(
  executable: string | null = hostExecutable(),
): Deno.PermissionOptionsObject {
  return {
    read: true,
    write: true,
    net: ["127.0.0.1"],
    // The two variables the packaged app's child needs to start cleanly (ADR-0490).
    env: [...SOLVE_ENVIRONMENT, "SYSTEMROOT", "SYSTEMDRIVE"],
    run: executable === null ? false : [executable],
    ffi: false,
    sys: false,
    // The workers the core starts load their code through it: under `deno task dev` that code
    // comes from JSR, and the compiled app has it built in.
    import: ["jsr.io:443"],
  };
}
