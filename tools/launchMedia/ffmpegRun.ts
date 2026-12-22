/**
 * @module
 * Runs ffmpeg for the launch media. The program is `ffmpeg` on the path, or the one named by
 * `NOTORIOUS_FFMPEG`. A run that fails or cannot start throws an `IOError` that names the first
 * arguments and never the whole command, and keeps ffmpeg's last words in its context for the log.
 */
import { IOError } from "@notorious/validation/errors";

/**
 * The ffmpeg program to run.
 */
export function ffmpegProgram(): string {
  const named = Deno.env.get("NOTORIOUS_FFMPEG")?.trim() ?? "";
  return named === "" ? "ffmpeg" : named;
}

/**
 * Runs ffmpeg with `args` and waits for it. Throws an `IOError` when it cannot start or exits with
 * anything but zero.
 */
export async function runFfmpeg(args: readonly string[]): Promise<void> {
  let output: Deno.CommandOutput;
  try {
    output = await new Deno.Command(ffmpegProgram(), {
      args: ["-hide_banner", "-loglevel", "error", ...args],
      stdout: "null",
      stderr: "piped",
    }).output();
  } catch (error) {
    throw new IOError({ message: "ffmpeg could not start", cause: error });
  }
  if (!output.success) {
    const said = new TextDecoder().decode(output.stderr).trim().split("\n").slice(-3).join(" ");
    throw new IOError({ message: `ffmpeg stopped with code ${output.code}: ${said}` });
  }
}
