/**
 * @module
 * A stand-in for `signtool.exe` that the signing tests run as a real program, so the stage's
 * arguments, its paths with spaces and its handling of an exit code cross a real process.
 * Run as `fakeSigntool.ts sign ...` or `fakeSigntool.ts verify ...`, it:
 *
 * - writes each call as a line of JSON to the file `FAKE_SIGNTOOL_LOG` names;
 * - on `sign`, reads the certificate file `/f` names, refuses with signtool's own words when
 *   `/p` is not `FAKE_SIGNTOOL_PASSWORD` (and echoes the password it was given, to prove the
 *   stage hides it), and otherwise appends a line to each file so a later step can tell it was
 *   signed;
 * - on `verify`, exits 1 unless every file ends with that line.
 */

/**
 * The line the fake appends to a file it signs.
 */
const SIGNED_MARK = "\nSIGNED-BY-FAKE-SIGNTOOL";

/**
 * Appends one call to the log.
 */
async function log(entry: unknown): Promise<void> {
  const path = Deno.env.get("FAKE_SIGNTOOL_LOG");
  if (path === undefined) return;
  await Deno.writeTextFile(path, `${JSON.stringify(entry)}\n`, { append: true });
}

/**
 * Prints a line to standard error.
 */
function complain(text: string): void {
  Deno.stderr.writeSync(new TextEncoder().encode(text + "\n"));
}

/**
 * Prints a line to standard output.
 */
function say(text: string): void {
  Deno.stdout.writeSync(new TextEncoder().encode(text + "\n"));
}

/**
 * The value that follows a switch, such as `/p`.
 */
function after(args: readonly string[], name: string): string | undefined {
  const at = args.indexOf(name);
  return at === -1 ? undefined : args[at + 1];
}

/**
 * Handles `sign`: checks the certificate and password, then marks the files.
 */
async function sign(args: readonly string[]): Promise<number> {
  const certificate = after(args, "/f");
  const password = after(args, "/p");
  const timestamp = after(args, "/tr");
  if (certificate === undefined || (await Deno.stat(certificate)).size === 0) {
    complain("SignTool Error: No certificates were found that met all the given criteria.");
    return 1;
  }
  if (Deno.env.get("FAKE_SIGNTOOL_NO_TIMESTAMP") === "1" || timestamp === undefined) {
    complain("SignTool Error: The specified timestamp server could not be reached.");
    return 1;
  }
  if (password !== Deno.env.get("FAKE_SIGNTOOL_PASSWORD")) {
    complain(`SignTool Error: The specified PFX password is not correct. (given ${password})`);
    return 1;
  }
  const files = args.slice(args.lastIndexOf("SHA256") + 1);
  for (const file of files) {
    await Deno.writeTextFile(file, SIGNED_MARK, { append: true });
    say(`Successfully signed: ${file}`);
  }
  return 0;
}

/**
 * Handles `verify`: every file must carry the mark.
 */
async function verify(args: readonly string[]): Promise<number> {
  if (args[1] !== "/pa") return 1;
  let failures = 0;
  for (const file of args.slice(2)) {
    if (!(await Deno.readTextFile(file)).endsWith(SIGNED_MARK)) {
      complain(`SignTool Error: No signature found. (${file})`);
      failures++;
    }
  }
  return failures === 0 ? 0 : 1;
}

if (import.meta.main) {
  const args = Deno.args;
  await log({ args });
  if (args[0] === "sign") Deno.exit(await sign(args));
  if (args[0] === "verify") Deno.exit(await verify(args));
  complain("SignTool Error: unknown command");
  Deno.exit(1);
}
