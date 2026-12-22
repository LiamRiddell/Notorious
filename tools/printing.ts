/**
 * @module
 *
 * How a script prints a line: to the standard streams directly rather than through `console`,
 * which the `no-console` lint keeps out of shipped code. Each line is written whole, however
 * long, before the call returns. This file imports nothing, so the Storybook scripts, which run
 * inside Storybook's own install where the workspace's packages do not resolve, print through
 * it too.
 */

/**
 * A stream that takes bytes and answers how many it wrote, as Deno's standard streams do.
 */
export interface ByteWriter {
  writeSync(bytes: Uint8Array): number;
}

const ENCODER = new TextEncoder();

/**
 * Writes `text` and a line break to `stream`, looping until every byte is written.
 */
export function writeLine(stream: ByteWriter, text: string): void {
  const bytes = ENCODER.encode(`${text}\n`);
  let written = 0;
  while (written < bytes.length) {
    const count = stream.writeSync(bytes.subarray(written));
    // A stream that takes nothing would loop forever; stop rather than hang.
    if (count <= 0) return;
    written += count;
  }
}

/**
 * Prints a line of a tool's result to standard output.
 */
export function printLine(text: string): void {
  writeLine(Deno.stdout, text);
}

/**
 * Prints a line about a problem to standard error.
 */
export function printError(text: string): void {
  writeLine(Deno.stderr, text);
}
