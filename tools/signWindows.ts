/**
 * @module
 * The certificate adapter of the signing provider interface (tools/signingProvider.ts, ADR-0346),
 * and the `signtool` helpers every provider shares: finding the tool and verifying signatures.
 * It is the signing stage of the Windows download (#1206, ADR-0341). `package:windows` calls it
 * after the build is checked and before the zip is written. Two secrets switch it on:
 *
 * - `WINDOWS_CERTIFICATE`, a PFX certificate file encoded as base64;
 * - `WINDOWS_CERTIFICATE_PASSWORD`, the password of that PFX.
 *
 * With both present it runs `signtool sign /fd SHA256` with an RFC 3161 timestamp on
 * `notorious.exe` and `notorious.dll`, then `signtool verify /pa` on the same files, so a build
 * that does not verify is never packed. With both absent (a missing secret reaches a workflow as
 * an empty string, which counts as absent) the build is unsigned and the stage says so; Notorious
 * ships unsigned until a certificate exists, since it is open source and the project has none. With
 * only one present the stage refuses, rather than quietly shipping unsigned a release that was
 * meant to be signed.
 *
 * The certificate is written to a folder of its own under `dist`, which is already writable by
 * the task, and removed when the stage ends, whether signing worked or not. The password is
 * passed to `signtool` as an argument, the only way it takes one, and is removed from anything
 * the stage reports.
 *
 * ```mermaid
 * flowchart LR
 *   Env[WINDOWS_CERTIFICATE and its password] --> Read{both present?}
 *   Read -->|neither| Unsigned[say the build is unsigned]
 *   Read -->|one| Refuse[refuse]
 *   Read -->|both| Find[find signtool]
 *   Find --> Pfx[write the PFX under dist]
 *   Pfx --> Sign[signtool sign /fd SHA256 /tr]
 *   Sign --> Verify[signtool verify /pa]
 *   Verify --> Remove[remove the PFX]
 *   Remove --> Zip[the zip is made from the signed files]
 * ```
 */
import { join } from "@std/path";
import { DELIMITER as WINDOWS_DELIMITER, join as joinWindows } from "@std/path/windows";
import {
  ArgumentError,
  FormatError,
  InvalidOperationError,
  NotFoundError,
} from "@notorious/validation/errors";
import type { SigningProvider } from "./signingProvider.ts";

/**
 * The variable holding the PFX certificate as base64.
 */
export const CERTIFICATE_VARIABLE = "WINDOWS_CERTIFICATE";

/**
 * The variable holding the PFX certificate's password.
 */
export const PASSWORD_VARIABLE = "WINDOWS_CERTIFICATE_PASSWORD";

/**
 * The variable that names the RFC 3161 timestamp server, when the default will not do.
 */
export const TIMESTAMP_VARIABLE = "WINDOWS_TIMESTAMP_URL";

/**
 * The variable that names `signtool.exe`, when it is neither on the path nor in the Windows SDK.
 */
export const SIGNTOOL_VARIABLE = "WINDOWS_SIGNTOOL";

/**
 * The timestamp server used when `WINDOWS_TIMESTAMP_URL` is not set. A timestamp keeps a
 * signature valid after the certificate that made it expires.
 */
export const DEFAULT_TIMESTAMP_URL = "http://timestamp.digicert.com";

/**
 * The files the stage signs, from the build folder: the launcher and the runtime library.
 * `AppIcon.ico` and the text files are not code and are left as they are.
 */
export const SIGNED_FILES: readonly string[] = ["notorious.exe", "notorious.dll"];

/**
 * The most a certificate file may hold once decoded; code signing PFX files are a few kilobytes.
 */
export const MAX_CERTIFICATE_BYTES = 1024 * 1024;

/**
 * The longest password accepted.
 */
export const MAX_PASSWORD_LENGTH = 1024;

/**
 * The longest signtool output kept in an error message.
 */
const MAX_REPORTED_OUTPUT = 2000;

/**
 * What the stage needs to sign: the certificate, its password and the timestamp server.
 */
export interface SigningSettings {
  /**
   * The PFX file's bytes.
   */
  readonly certificate: Uint8Array<ArrayBuffer>;
  /**
   * The PFX file's password.
   */
  readonly password: string;
  /**
   * The RFC 3161 timestamp server's address.
   */
  readonly timestampUrl: string;
  /**
   * The `signtool.exe` to run, when `WINDOWS_SIGNTOOL` names one.
   */
  readonly signtool?: string;
}

/**
 * What a run of a program printed and how it ended.
 */
export interface ToolRun {
  /**
   * The exit code.
   */
  readonly code: number;
  /**
   * Standard output and standard error, one after the other.
   */
  readonly output: string;
}

/**
 * Runs a program with arguments, given one by one so a path with spaces needs no quoting.
 */
export type ToolRunner = (program: string, args: readonly string[]) => Promise<ToolRun>;

/**
 * The places `signtool.exe` is looked for.
 */
export interface ToolSearch {
  /**
   * Reads an environment variable, undefined when it is not set.
   */
  readonly variable: (name: string) => string | undefined;
  /**
   * True when the path is a file.
   */
  readonly isFile: (path: string) => Promise<boolean>;
  /**
   * The names in a folder; none when the folder is not there.
   */
  readonly list: (folder: string) => Promise<string[]>;
}

/**
 * The text that says a build is unsigned, printed when no certificate is given.
 */
export const UNSIGNED_NOTICE =
  `The build is unsigned: ${CERTIFICATE_VARIABLE} and ${PASSWORD_VARIABLE} are not set, so Windows SmartScreen will warn on first launch.`;

/**
 * True when an environment value holds something: a missing variable and a secret a workflow
 * could not find (an empty string) both mean nothing.
 */
function present(value: string | undefined): value is string {
  return value !== undefined && value.trim() !== "";
}

/**
 * Decodes the base64 certificate. Throws when it is not base64, is empty or is larger than a
 * certificate file should be.
 */
export function decodeCertificate(encoded: string): Uint8Array<ArrayBuffer> {
  const compact = encoded.replace(/\s+/g, "");
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(compact)) {
    throw new FormatError({ message: `${CERTIFICATE_VARIABLE} is not base64` });
  }
  if (compact.length > Math.ceil(MAX_CERTIFICATE_BYTES / 3) * 4) {
    throw new FormatError({
      message: `${CERTIFICATE_VARIABLE} is larger than ${MAX_CERTIFICATE_BYTES} bytes`,
    });
  }
  let binary: string;
  try {
    binary = atob(compact);
  } catch (error) {
    if (!(error instanceof DOMException)) throw error;
    throw new FormatError({ message: `${CERTIFICATE_VARIABLE} is not base64`, cause: error });
  }
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

/**
 * The timestamp server's address, checked to be an http or https address with no credentials.
 */
export function checkTimestampUrl(address: string): string {
  let url: URL;
  try {
    url = new URL(address);
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    throw new ArgumentError({
      message: `${TIMESTAMP_VARIABLE} is not an address`,
      cause: error,
    });
  }
  const allowed = url.protocol === "http:" || url.protocol === "https:";
  if (!allowed || url.username !== "" || url.password !== "" || address.length > 2048) {
    throw new ArgumentError({
      message: `${TIMESTAMP_VARIABLE} must be an http or https address with no credentials`,
    });
  }
  return address;
}

/**
 * Reads the stage's settings from the environment. Undefined when neither secret is given,
 * which means an unsigned build; throws when only one is given or a value is malformed.
 */
export function readSigningSettings(
  variable: (name: string) => string | undefined,
): SigningSettings | undefined {
  const encoded = variable(CERTIFICATE_VARIABLE);
  const password = variable(PASSWORD_VARIABLE);
  // Neither secret means an unsigned build; exactly one is a mistake worth stopping for.
  const hasCertificate = present(encoded);
  const hasPassword = present(password);
  if (!hasCertificate && !hasPassword) return undefined;
  if (!hasCertificate || !hasPassword) {
    throw new ArgumentError({
      message: `${hasCertificate ? PASSWORD_VARIABLE : CERTIFICATE_VARIABLE} is not set, ` +
        `but ${hasCertificate ? CERTIFICATE_VARIABLE : PASSWORD_VARIABLE} is; ` +
        "set both to sign the build, or neither to leave it unsigned",
    });
  }
  if (password.length > MAX_PASSWORD_LENGTH || password.includes("\u0000")) {
    throw new ArgumentError({ message: `${PASSWORD_VARIABLE} is too long or holds a null` });
  }
  const certificate = decodeCertificate(encoded);
  if (certificate.length === 0) {
    throw new FormatError({ message: `${CERTIFICATE_VARIABLE} holds no bytes` });
  }
  const timestamp = variable(TIMESTAMP_VARIABLE);
  const timestampUrl = present(timestamp)
    ? checkTimestampUrl(timestamp.trim())
    : DEFAULT_TIMESTAMP_URL;
  const signtool = variable(SIGNTOOL_VARIABLE);
  return present(signtool)
    ? { certificate, password, timestampUrl, signtool: signtool.trim() }
    : { certificate, password, timestampUrl };
}

/**
 * The Windows SDK's version folders in a `bin` folder, newest first (`10.0.26100.0` before
 * `10.0.19041.0`), ignoring any other name.
 */
export function sdkVersionsNewestFirst(names: readonly string[]): string[] {
  const parsed = names.flatMap((name) => {
    const match = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(name);
    return match === null ? [] : [{ name, parts: match.slice(1).map(Number) }];
  });
  parsed.sort((left, right) => {
    for (let i = 0; i < 4; i++) {
      const difference = (right.parts[i] ?? 0) - (left.parts[i] ?? 0);
      if (difference !== 0) return difference;
    }
    return 0;
  });
  return parsed.map((entry) => entry.name);
}

/**
 * Finds `signtool.exe`: the file `WINDOWS_SIGNTOOL` names, else the first on the path, else the
 * newest Windows SDK's x64 one, else the one the SDK keeps for ClickOnce. Throws when there is
 * none, naming where it looked, since a release asked to be signed must not go out unsigned.
 * The search reads Windows paths (backslashes, `;` between folders) on whatever system runs it,
 * because `signtool.exe` and its folders are Windows' and the search is told what they hold.
 */
export async function findSigntool(search: ToolSearch, named?: string): Promise<string> {
  if (named !== undefined) {
    if (await search.isFile(named)) return named;
    throw new NotFoundError({
      message: `${SIGNTOOL_VARIABLE} names ${named}, which is not a file`,
    });
  }
  // First, the folders of the path, in order.
  for (const folder of (search.variable("PATH") ?? "").split(WINDOWS_DELIMITER)) {
    if (folder === "") continue;
    const candidate = joinWindows(folder, "signtool.exe");
    if (await search.isFile(candidate)) return candidate;
  }
  // Then the SDK's version folders, the newest first; a folder without the tool is passed over.
  const programs = search.variable("ProgramFiles(x86)") ?? "C:\\Program Files (x86)";
  const bin = joinWindows(programs, "Windows Kits", "10", "bin");
  for (const version of sdkVersionsNewestFirst(await search.list(bin))) {
    const candidate = joinWindows(bin, version, "x64", "signtool.exe");
    if (await search.isFile(candidate)) return candidate;
  }
  // Last, the copy the SDK keeps for ClickOnce.
  const clickOnce = joinWindows(
    programs,
    "Microsoft SDKs",
    "ClickOnce",
    "SignTool",
    "signtool.exe",
  );
  if (await search.isFile(clickOnce)) return clickOnce;
  throw new NotFoundError({
    message: "signtool.exe was not found on the path or in the Windows SDK; install the Windows " +
      `SDK or set ${SIGNTOOL_VARIABLE} to its path`,
  });
}

/**
 * Looks for the tool on this machine's file system and environment.
 */
export const MACHINE_SEARCH: ToolSearch = {
  variable: (name) => Deno.env.get(name),
  isFile: async (path) => {
    try {
      return (await Deno.stat(path)).isFile;
    } catch (error) {
      if (!(error instanceof Deno.errors.NotFound)) throw error;
      return false;
    }
  },
  list: async (folder) => {
    const names: string[] = [];
    try {
      for await (const entry of Deno.readDir(folder)) names.push(entry.name);
    } catch (error) {
      if (!(error instanceof Deno.errors.NotFound)) throw error;
    }
    return names;
  },
};

/**
 * Runs a program on this machine and collects what it printed. A program that cannot be
 * started is reported as not found.
 */
export async function runTool(program: string, args: readonly string[]): Promise<ToolRun> {
  try {
    const result = await new Deno.Command(program, {
      args: [...args],
      stdin: "null",
      stdout: "piped",
      stderr: "piped",
    }).output();
    const decoder = new TextDecoder();
    return {
      code: result.code,
      output: decoder.decode(result.stdout) + decoder.decode(result.stderr),
    };
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
    throw new NotFoundError({ message: `${program} could not be started`, cause: error });
  }
}

/**
 * What a tool printed with the password taken out, cut to a length an error message can carry.
 * The password is never in a message, a log or a console.
 */
export function reportedOutput(output: string, password: string): string {
  const hidden = password === "" ? output : output.split(password).join("***");
  const trimmed = hidden.trim();
  return trimmed.length > MAX_REPORTED_OUTPUT
    ? `${trimmed.slice(0, MAX_REPORTED_OUTPUT)}...`
    : trimmed;
}

/**
 * The `signtool sign` arguments for the certificate file and the files to sign.
 */
export function signArguments(
  certificatePath: string,
  settings: SigningSettings,
  files: readonly string[],
): string[] {
  return [
    "sign",
    "/fd",
    "SHA256",
    "/f",
    certificatePath,
    "/p",
    settings.password,
    "/tr",
    settings.timestampUrl,
    "/td",
    "SHA256",
    ...files,
  ];
}

/**
 * The `signtool verify` arguments: the default Authenticode policy, which checks the signature,
 * that it chains to a trusted root and that the file has not changed since.
 */
export function verifyArguments(files: readonly string[]): string[] {
  return ["verify", "/pa", ...files];
}

/**
 * What the stage needs from the machine: where to look for signtool and how to run it.
 */
export interface SigningTools {
  /**
   * Where `signtool.exe` is looked for.
   */
  readonly search: ToolSearch;
  /**
   * How a program is run.
   */
  readonly run: ToolRunner;
}

/**
 * The tools of this machine.
 */
export const MACHINE_TOOLS: SigningTools = { search: MACHINE_SEARCH, run: runTool };

/**
 * Signs the build's launcher and runtime library in place, without verifying them. The
 * certificate is written under `scratchFolder` for the length of the call and removed after it,
 * even when signing fails. Throws when signtool is missing or signing fails (a wrong password, an
 * unreachable timestamp server). A file signtool could not finish is left unsigned, since it
 * writes a signature only when it can complete it.
 */
export async function signFiles(
  buildFolder: string,
  scratchFolder: string,
  settings: SigningSettings,
  tools: SigningTools = MACHINE_TOOLS,
): Promise<void> {
  // The tool is found before anything is written, so a missing one leaves no certificate behind.
  const signtool = await findSigntool(tools.search, settings.signtool);
  const files = SIGNED_FILES.map((name) => join(buildFolder, name));
  const certificateFolder = await Deno.makeTempDir({ dir: scratchFolder, prefix: ".signing-" });
  try {
    const certificatePath = join(certificateFolder, "certificate.pfx");
    await Deno.writeFile(certificatePath, settings.certificate, { mode: 0o600 });
    const signed = await tools.run(signtool, signArguments(certificatePath, settings, files));
    if (signed.code !== 0) {
      throw new InvalidOperationError({
        message: `signtool could not sign the build (exit ${signed.code}): ${
          reportedOutput(signed.output, settings.password)
        }`,
      });
    }
  } finally {
    await Deno.remove(certificateFolder, { recursive: true });
  }
}

/**
 * Verifies the build's launcher and runtime library with `signtool verify /pa`, which checks each
 * signature, that it chains to a trusted root and that the file has not changed since. Whatever
 * signed them, the build is packed only when this passes. Throws when signtool is missing or a
 * signature does not verify; `hidden` lists text (a password, a token) removed from what is
 * reported.
 */
export async function verifyFiles(
  buildFolder: string,
  settings: { readonly signtool?: string | undefined },
  tools: SigningTools = MACHINE_TOOLS,
  hidden: readonly string[] = [],
): Promise<void> {
  const signtool = await findSigntool(tools.search, settings.signtool);
  const files = SIGNED_FILES.map((name) => join(buildFolder, name));
  const verified = await tools.run(signtool, verifyArguments(files));
  if (verified.code !== 0) {
    const output = hidden.reduce((text, secret) => reportedOutput(text, secret), verified.output);
    throw new InvalidOperationError({
      message: `signtool could not verify the signatures (exit ${verified.code}): ${output}`,
    });
  }
}

/**
 * Signs the build's launcher and runtime library in place and verifies them. Throws when
 * signtool is missing, signing fails or a signature does not verify, and the caller packs
 * nothing.
 */
export async function signBuild(
  buildFolder: string,
  scratchFolder: string,
  settings: SigningSettings,
  tools: SigningTools = MACHINE_TOOLS,
): Promise<readonly string[]> {
  await signFiles(buildFolder, scratchFolder, settings, tools);
  await verifyFiles(buildFolder, settings, tools, [settings.password]);
  return SIGNED_FILES;
}

/**
 * The certificate adapter of the signing provider interface: signs the build's files with
 * `signtool` and the PFX certificate in `settings`. It does not verify; the caller verifies
 * whatever a provider signed.
 */
export function certificateProvider(
  settings: SigningSettings,
  tools: SigningTools = MACHINE_TOOLS,
): SigningProvider {
  return {
    name: "certificate",
    description: `a PFX certificate (${CERTIFICATE_VARIABLE}) through signtool`,
    secrets: [settings.password],
    sign: (job) => signFiles(job.buildFolder, job.scratchFolder, settings, tools),
  };
}
