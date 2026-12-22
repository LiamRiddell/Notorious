/**
 * @module
 * The real process behind a warm session (ADR-0638): the owner's installed `claude`, started once
 * for a thread with stream-json input, so every turn after the first skips the start up. It is given
 * the same allowlisted environment, settings and guard as a cold run (`claudeCommand.ts`), and a key or
 * token variable never reaches it. `spawnSession` is the generic part, so a test can run a stand-in
 * program that speaks the same lines.
 */
import { ignoreExpected } from "@notorious/validation/errors";
import { loggedFallback } from "@notorious/validation/errorReports";
import { childEnvironment, claudeArguments } from "./claudeCommand.ts";
import { type SessionConfig, type SessionProcess } from "./warmSession.ts";

/**
 * Starts the owner's `claude` as a warm session in `config.root`.
 */
export function spawnWarmClaude(config: SessionConfig): SessionProcess {
  return spawnSession("claude", claudeArguments(true, config.settingsPath), config.root);
}

/**
 * Starts `command` with `args` in `cwd` and wraps it as a session: lines in on stdin, lines out on
 * stdout, an `ended` promise that settles when it exits however it exits, and a `kill` that is safe to
 * call again. Standard error is discarded, as in a cold run.
 */
export function spawnSession(command: string, args: string[], cwd: string): SessionProcess {
  const child = new Deno.Command(command, {
    args,
    cwd,
    clearEnv: true,
    env: childEnvironment(Deno.env),
    stdin: "piped",
    stdout: "piped",
    stderr: "null",
  }).spawn();
  const writer = child.stdin.getWriter();
  const reader = child.stdout.getReader();
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  const lines: string[] = [];
  let rest = "";
  let finished = false;
  let exited = false;
  const ended = child.status.then(
    () => void (exited = true),
    (error: unknown) => {
      exited = true;
      loggedFallback(error, undefined, "process");
    },
  );
  return {
    ended,
    async send(line: string): Promise<void> {
      await writer.write(encoder.encode(`${line}\n`));
    },
    async nextLine(): Promise<string | null> {
      while (lines.length === 0) {
        if (finished) return null;
        const chunk = await reader.read();
        if (chunk.done) {
          finished = true;
          if (rest !== "") lines.push(rest);
          rest = "";
          continue;
        }
        rest += decoder.decode(chunk.value, { stream: true });
        const parts = rest.split("\n");
        rest = parts.pop() ?? "";
        lines.push(...parts);
      }
      return lines.shift() ?? null;
    },
    kill(): void {
      if (exited) return;
      try {
        child.kill();
      } catch (error) {
        // A process that has exited already cannot be killed again, which is the state wanted;
        // Windows says so with "access denied" when the exit is a moment old.
        ignoreExpected(error, TypeError, Deno.errors.PermissionDenied, Deno.errors.NotFound);
      }
    },
  };
}
