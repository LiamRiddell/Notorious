/**
 * @module
 * The Linux Secret Service (#1462, ADR-0352): GNOME Keyring, KWallet and any other program that
 * owns `org.freedesktop.secrets` on the person's session bus, reached through `secret-tool`, the
 * command line tool of libsecret. One secret is kept, read back and deleted under a name of
 * Notorious's own (`Notorious/<kind>/<id>`, `@notorious/protocol`'s `secretTarget`) with the
 * attributes `service notorious` and `target <the name>`.
 *
 * The secret goes to the tool on its standard input and comes back on its standard output, never
 * in its arguments, where another program on the computer could read it. The arguments are fixed
 * words and a name that has been read through `SECRET_TARGET` (it starts with a letter and holds
 * no space, so it can be no option). Libsecret's own C interface takes a variable argument list,
 * which Deno's FFI cannot call, and speaking to the session bus directly would mean holding a
 * D-Bus connection and the Secret Service's key exchange in the worker; the tool is one
 * permission, `--allow-run=secret-tool`, held by the credential worker alone.
 *
 * The logic is written over `ToolRunner`, so it is tested against a keyring made of a map;
 * `secretToolRunner` runs the real tool. A computer with no running keyring (a server, a
 * container, a session with no bus) answers with `NO_KEYRING`, one sentence, so the core can keep
 * the keys in an encrypted file instead. Every other failure is one fixed sentence with the tool's
 * exit code beside it, never the tool's own words, which can hold the name.
 *
 * ```mermaid
 * flowchart LR
 *   WRITE["write: name, secret"] -->|"secret-tool store, secret on stdin"| KEYRING[("Secret Service")]
 *   READ["read: name"] -->|"secret-tool lookup"| KEYRING
 *   KEYRING -->|"secret on stdout, or exit 1 and nothing"| READ
 *   REMOVE["remove: name"] -->|"secret-tool clear"| KEYRING
 *   KEYRING -.->|"no bus, no service, no tool"| NONE["NO_KEYRING"]
 * ```
 */
import { IOError, NotSupportedError } from "@notorious/validation/errors";
import { MAX_SECRET_LENGTH } from "@notorious/protocol";
import { checkedSecret, checkedTarget, type CredentialCalls } from "./win32Credentials.ts";
import { secretFromUtf8, utf8Bytes } from "./macKeychain.ts";

/**
 * The program the credential worker may run on Linux, and nothing else.
 */
export const SECRET_TOOL = "secret-tool";

/**
 * What every failure of the keyring says. It names no item and no secret.
 */
export const KEYRING_FAILED = "The keyring could not keep the secret.";

/**
 * What a computer with no running keyring says, in one sentence.
 */
export const NO_KEYRING = "No keyring is running on this computer.";

/**
 * The attribute every item carries beside its name, which keeps Notorious's items apart from
 * every other program's.
 */
export const KEYRING_SERVICE = "notorious";

/**
 * What the tool did: its exit code, what it wrote, and what it said of itself.
 */
export interface ToolResult {
  readonly code: number;
  readonly stdout: Uint8Array;
  readonly stderr: string;
}

/**
 * Runs `secret-tool` with `args`, giving it `stdin` (the secret) when there is one. Rejects when
 * the tool cannot be started at all.
 */
export type ToolRunner = (
  args: readonly string[],
  stdin: Uint8Array | null,
) => Promise<ToolResult>;

/**
 * Words the tool says when the session has no bus or no service to keep secrets: it could not
 * connect, nothing owns the Secret Service's name, or a D-Bus session could not be started.
 */
const NO_SERVICE =
  /cannot autolaunch d-bus|org\.freedesktop\.secrets|failed to connect|no such (?:interface|object)|dbus|d-bus|org\.freedesktop\.dbus/i;

/**
 * The failure of a tool that exited with a code the keyring does not explain.
 */
function failed(call: string, code: number): IOError {
  return new IOError({
    code: "shell.keyring-failed",
    message: KEYRING_FAILED,
    part: "shell",
    context: { call, code },
  });
}

/**
 * The refusal of a computer with no running keyring.
 */
export function noKeyring(): NotSupportedError {
  return new NotSupportedError({ code: "shell.no-keyring", message: NO_KEYRING, part: "shell" });
}

/**
 * Runs the tool, and answers its result, or throws NO_KEYRING when it is not there to run (the
 * program is not installed) or says the session has no service.
 */
async function ask(
  run: ToolRunner,
  args: readonly string[],
  stdin: Uint8Array | null,
): Promise<ToolResult> {
  let result: ToolResult;
  try {
    result = await run(args, stdin);
  } catch (error) {
    // A program that is not installed is a computer with no keyring; any other failure goes on.
    if (error instanceof Deno.errors.NotFound) throw noKeyring();
    throw error;
  }
  if (result.code !== 0 && NO_SERVICE.test(result.stderr)) throw noKeyring();
  return result;
}

/**
 * The attribute words that name an item: its service and its name.
 */
function itemWords(target: string): string[] {
  return ["service", KEYRING_SERVICE, "target", target];
}

/**
 * The credential worker's calls over `run`: each name and secret is checked before the tool is
 * run, and a secret's bytes are zeroed after.
 */
export function secretServiceCalls(run: ToolRunner): CredentialCalls {
  return {
    write: async (target, secret) => {
      const words = itemWords(checkedTarget(target));
      const password = utf8Bytes(checkedSecret(secret));
      try {
        const result = await ask(run, ["store", "--label=Notorious", ...words], password);
        if (result.code !== 0) throw failed("store", result.code);
      } finally {
        password.fill(0);
      }
    },
    read: async (target) => {
      const result = await ask(run, ["lookup", ...itemWords(checkedTarget(target))], null);
      try {
        // Nothing kept is the tool's exit code 1 with nothing written.
        if (result.code === 1 && result.stdout.byteLength === 0) return null;
        if (result.code !== 0) throw failed("lookup", result.code);
        const secret = secretFromUtf8(result.stdout);
        // What is kept under the name and is not a secret of ours is a failure, never a secret.
        if (secret === null) throw failed("lookup", 0);
        return secret;
      } finally {
        result.stdout.fill(0);
      }
    },
    remove: async (target) => {
      const result = await ask(run, ["clear", ...itemWords(checkedTarget(target))], null);
      // Nothing kept there is not an error, and the tool says it with exit code 1 and no words.
      if (result.code !== 0 && !(result.code === 1 && result.stderr.trim() === "")) {
        throw failed("clear", result.code);
      }
    },
  };
}

/**
 * The most bytes read from the tool: a secret of ours is at most MAX_SECRET_LENGTH characters of
 * at most four bytes each, so anything longer that another program put under the name is cut.
 */
const MAX_TOOL_OUTPUT = MAX_SECRET_LENGTH * 4 + 16;

/**
 * Runs the real `secret-tool`: the secret is written to its standard input, which is then closed,
 * and its output is read to the limit and no further.
 */
export const secretToolRunner: ToolRunner = async (
  args: readonly string[],
  stdin: Uint8Array | null,
): Promise<ToolResult> => {
  const command = new Deno.Command(SECRET_TOOL, {
    args: [...args],
    stdin: stdin === null ? "null" : "piped",
    stdout: "piped",
    stderr: "piped",
  });
  const child = command.spawn();
  if (stdin !== null) {
    const writer = child.stdin.getWriter();
    await writer.write(stdin);
    await writer.close();
  }
  const output = await child.output();
  return {
    code: output.code,
    stdout: output.stdout.subarray(0, MAX_TOOL_OUTPUT),
    stderr: new TextDecoder().decode(output.stderr.subarray(0, 4_096)),
  };
};

/**
 * The Secret Service's calls over the real tool. Available wherever the worker may run it; whether
 * a keyring answers is found by asking.
 */
export function loadSecretServiceCalls(): CredentialCalls | null {
  if (Deno.build.os !== "linux") return null;
  if (Deno.permissions.querySync({ name: "run", command: SECRET_TOOL }).state !== "granted") {
    return null;
  }
  return secretServiceCalls(secretToolRunner);
}
