/**
 * @module
 * Checks, before the dev agent starts, that the owner's `claude` command is installed. It runs
 * `claude --version` with the same allowlisted environment the agent gets and reads nothing else:
 * it never opens the login's files. Whether the owner is signed in shows on the first run, where
 * the panel reports the agent's own words.
 */
import { childEnvironment } from "./agent.ts";

/**
 * Answers null when `claude` runs, or plain words saying what to do when it does not.
 */
export async function claudeIsReady(root: string): Promise<string | null> {
  try {
    const output = await new Deno.Command("claude", {
      args: ["--version"],
      cwd: root,
      clearEnv: true,
      env: childEnvironment(Deno.env),
      stdout: "null",
      stderr: "null",
    }).output();
    return output.success
      ? null
      : "`claude --version` failed. Open a terminal, run `claude`, and sign in.";
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) {
      return "the `claude` command is not installed. Install Claude Code and sign in, then start again.";
    }
    throw error;
  }
}
