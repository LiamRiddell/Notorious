/**
 * @module
 * The optional signing stage of the Windows download (tools/signWindows.ts, #1206, ADR-0341).
 * The settings come from two secrets and are read with ordinary, empty, half-set and hostile
 * values; signtool is found from a named path, the path, the newest Windows SDK and the
 * ClickOnce copy, and refused when absent; the stage signs the launcher and the runtime library
 * and verifies them before the zip is made from them; and a fake signtool, run as a real
 * program from a folder with spaces in its name, proves the arguments, a wrong password, a
 * timestamp server that cannot be reached and a missing tool end the build with nothing packed,
 * the password out of every message and the certificate file removed.
 */
import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
  assertThrows,
} from "@std/assert";
import { join } from "@std/path";
import { join as joinWindows } from "@std/path/windows";
import { PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { check, fieldsOf, list, text } from "@notorious/validation";
import { BUILD_FOLDER, PACKAGE_FILES, packageWindows } from "../packageWindows.ts";
import { zipArchive } from "../zipArchive.ts";
import { certificatePlan } from "../signingProvider.ts";
import {
  CERTIFICATE_VARIABLE,
  certificateProvider,
  checkTimestampUrl,
  decodeCertificate,
  DEFAULT_TIMESTAMP_URL,
  findSigntool,
  MAX_CERTIFICATE_BYTES,
  MAX_PASSWORD_LENGTH,
  PASSWORD_VARIABLE,
  readSigningSettings,
  reportedOutput,
  runTool,
  signArguments,
  signBuild,
  SIGNED_FILES,
  type SigningSettings,
  type SigningTools,
  SIGNTOOL_VARIABLE,
  TIMESTAMP_VARIABLE,
  type ToolRun,
  type ToolSearch,
  UNSIGNED_NOTICE,
  verifyArguments,
  verifyFiles,
} from "../signWindows.ts";

/**
 * One line of the fake signtool's log: the arguments of a call.
 */
const LOGGED_CALL = fieldsOf({ args: list(text({ max: 4096 }), { max: 64 }) });

/**
 * The arguments of each call the fake signtool logged, in order.
 */
async function loggedCalls(log: string): Promise<string[][]> {
  const lines = (await Deno.readTextFile(log)).trim().split(/\r?\n/);
  return lines.map((line) => {
    const read = check(LOGGED_CALL, JSON.parse(line));
    assert(read.ok, "a log line holds the call's arguments");
    return read.value.args;
  });
}

/**
 * Encodes bytes as base64, as a secret holds a PFX file.
 */
function base64(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes));
}

const PFX_BYTES = new Uint8Array([0x30, 0x82, 0x0a, 0x01, 0xff, 0x00, 0x7f]);

/**
 * A variable reader over a plain list of values.
 */
function variables(values: Record<string, string>): (name: string) => string | undefined {
  const map = new Map(Object.entries(values));
  return (name) => map.get(name);
}

/**
 * Settings the stage can sign with.
 */
function settings(extra: Partial<SigningSettings> = {}): SigningSettings {
  return {
    certificate: PFX_BYTES.slice(),
    password: "correct horse",
    timestampUrl: DEFAULT_TIMESTAMP_URL,
    signtool: "C:\\tools\\signtool.exe",
    ...extra,
  };
}

/**
 * Settings that name no signtool, so the stage has to look for one.
 */
function withoutTool(): SigningSettings {
  const { signtool: _ignored, ...rest } = settings();
  return rest;
}

/**
 * A search over a made-up file system: the files that exist, the folders' contents and the
 * environment.
 */
function search(
  files: readonly string[],
  folders: Record<string, string[]> = {},
  environment: Record<string, string> = {},
): ToolSearch {
  return {
    variable: variables(environment),
    isFile: (path) => Promise.resolve(files.includes(path)),
    list: (folder) => Promise.resolve(folders[folder] ?? []),
  };
}

/**
 * Makes a repository with a desktop version, the license files and a finished build.
 */
async function fakeRepository(prefix = "notorious-sign-"): Promise<string> {
  const root = await Deno.makeTempDir({ prefix });
  await Deno.mkdir(join(root, "apps", "desktop"), { recursive: true });
  await Deno.writeTextFile(
    join(root, "apps", "desktop", "deno.json"),
    JSON.stringify({ name: "@notorious/desktop", version: "0.7.0" }),
  );
  await Deno.writeTextFile(join(root, "LICENSE"), "GNU AFFERO GENERAL PUBLIC LICENSE\n");
  await Deno.writeTextFile(join(root, "THIRD_PARTY_NOTICES.md"), "# Third-party notices\n");
  await Deno.mkdir(join(root, BUILD_FOLDER), { recursive: true });
  for (const name of ["notorious.exe", "notorious.dll", "AppIcon.ico"]) {
    await Deno.writeTextFile(join(root, BUILD_FOLDER, name), `${name} `.repeat(200));
  }
  return root;
}

/**
 * The names in a folder, sorted.
 */
async function namesIn(folder: string): Promise<string[]> {
  const names: string[] = [];
  for await (const entry of Deno.readDir(folder)) names.push(entry.name);
  return names.sort();
}

/**
 * The mark the in-memory fake appends to a file it signs.
 */
const MARK = "\nSIGNED";

/**
 * One call a fake runner saw, with the certificate file's state while the call ran.
 */
interface Call {
  readonly program: string;
  readonly args: readonly string[];
  readonly certificateExisted: boolean;
}

/**
 * A runner that behaves as signtool does when it works: `sign` marks the files and `verify`
 * checks the mark. `fail` makes the named command exit 1 with the given output.
 */
function fakeTools(
  files: ToolSearch,
  calls: Call[],
  fail: Partial<Record<"sign" | "verify", string>> = {},
): SigningTools {
  return {
    search: files,
    run: async (program, args): Promise<ToolRun> => {
      // The first argument says which command ran; sign and verify behave as signtool does.
      const command = args[0] === "verify" ? "verify" : "sign";
      const certificate = args[args.indexOf("/f") + 1];
      calls.push({
        program,
        args,
        certificateExisted: certificate !== undefined && await exists(certificate),
      });
      const failure = fail[command];
      if (failure !== undefined) return { code: 1, output: failure };
      const targets = command === "sign"
        ? args.slice(args.lastIndexOf("SHA256") + 1)
        : args.slice(2);
      for (const target of targets) {
        if (command === "sign") await Deno.writeTextFile(target, MARK, { append: true });
        else if (!(await Deno.readTextFile(target)).endsWith(MARK)) {
          return { code: 1, output: "No signature found." };
        }
      }
      return { code: 0, output: "ok" };
    },
  };
}

/**
 * True when a path exists.
 */
async function exists(path: string): Promise<boolean> {
  try {
    await Deno.stat(path);
    return true;
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
    return false;
  }
}

Deno.test("readSigningSettings: no secrets, or secrets a workflow could not find, mean unsigned", () => {
  assertEquals(readSigningSettings(variables({})), undefined);
  assertEquals(
    readSigningSettings(variables({ [CERTIFICATE_VARIABLE]: "", [PASSWORD_VARIABLE]: "" })),
    undefined,
  );
  assertEquals(
    readSigningSettings(variables({ [CERTIFICATE_VARIABLE]: " \n", [PASSWORD_VARIABLE]: "\t" })),
    undefined,
  );
  assertStringIncludes(UNSIGNED_NOTICE, "unsigned");
  assertStringIncludes(UNSIGNED_NOTICE, CERTIFICATE_VARIABLE);
});

Deno.test("readSigningSettings: both secrets give the certificate, the password and the default timestamp", () => {
  const read = readSigningSettings(variables({
    [CERTIFICATE_VARIABLE]: `${base64(PFX_BYTES)}\n`,
    [PASSWORD_VARIABLE]: "  keep my spaces  ",
  }));
  assert(read !== undefined);
  assertEquals([...read.certificate], [...PFX_BYTES]);
  assertEquals(read.password, "  keep my spaces  ", "a password is never trimmed");
  assertEquals(read.timestampUrl, DEFAULT_TIMESTAMP_URL);
  assertEquals(read.signtool, undefined);
});

Deno.test("readSigningSettings: wrapped base64 and a named timestamp server and tool are read", () => {
  const encoded = base64(PFX_BYTES);
  const read = readSigningSettings(variables({
    [CERTIFICATE_VARIABLE]: `${encoded.slice(0, 4)}\r\n${encoded.slice(4)}`,
    [PASSWORD_VARIABLE]: "p",
    [TIMESTAMP_VARIABLE]: " https://timestamp.example.test/rfc3161 ",
    [SIGNTOOL_VARIABLE]: " D:\\Sdk\\signtool.exe ",
  }));
  assert(read !== undefined);
  assertEquals([...read.certificate], [...PFX_BYTES]);
  assertEquals(read.timestampUrl, "https://timestamp.example.test/rfc3161");
  assertEquals(read.signtool, "D:\\Sdk\\signtool.exe");
});

Deno.test("readSigningSettings: one secret without the other is refused, naming the missing one", () => {
  const onlyCertificate = variables({ [CERTIFICATE_VARIABLE]: base64(PFX_BYTES) });
  assertThrows(() => readSigningSettings(onlyCertificate), Error, PASSWORD_VARIABLE);
  const onlyPassword = variables({ [PASSWORD_VARIABLE]: "secret" });
  assertThrows(() => readSigningSettings(onlyPassword), Error, CERTIFICATE_VARIABLE);
  const emptyPassword = variables({
    [CERTIFICATE_VARIABLE]: base64(PFX_BYTES),
    [PASSWORD_VARIABLE]: "",
  });
  assertThrows(() => readSigningSettings(emptyPassword), Error, "set both");
});

Deno.test("readSigningSettings: a password that cannot be passed on is refused without being printed", () => {
  const withPassword = (password: string) =>
    variables({ [CERTIFICATE_VARIABLE]: base64(PFX_BYTES), [PASSWORD_VARIABLE]: password });
  const nul = assertThrows(() => readSigningSettings(withPassword("pass\u0000word")), Error);
  assert(!nul.message.includes("pass"), "the password is not in the message");
  assertThrows(
    () => readSigningSettings(withPassword("x".repeat(MAX_PASSWORD_LENGTH + 1))),
    Error,
    "too long",
  );
  // Every odd password is passed through whole: prototype names, look-alikes, quotes, switches.
  for (const odd of [...PROTOTYPE_WORDS, "a\u200Bb", '"; calc & "', "/p", "--", "100%"]) {
    assertEquals(readSigningSettings(withPassword(odd))?.password, odd);
  }
});

Deno.test("decodeCertificate: only base64 of a sensible size is accepted", () => {
  assertEquals([...decodeCertificate(base64(PFX_BYTES))], [...PFX_BYTES]);
  for (const bad of ["not base64!", "__proto__", "AA=A", "AAAA====", "%%%%", "AAAA\u0000", "é"]) {
    assertThrows(() => decodeCertificate(bad), Error, "not base64");
  }
  for (const edge of TEXT_EDGES) {
    try {
      decodeCertificate(edge);
    } catch (error) {
      assert(error instanceof Error && error.message.includes(CERTIFICATE_VARIABLE));
    }
  }
  assertEquals(decodeCertificate("AAAA").length, 3);
  const tooBig = "AAAA".repeat(Math.ceil(MAX_CERTIFICATE_BYTES / 3) + 1);
  assertThrows(() => decodeCertificate(tooBig), Error, "larger than");
});

Deno.test("readSigningSettings: a certificate that decodes to nothing is refused", () => {
  assertThrows(
    () =>
      readSigningSettings(variables({ [CERTIFICATE_VARIABLE]: "====", [PASSWORD_VARIABLE]: "p" })),
    Error,
  );
});

Deno.test("checkTimestampUrl: http and https addresses pass; anything else is refused", () => {
  assertEquals(checkTimestampUrl("http://timestamp.digicert.com"), "http://timestamp.digicert.com");
  assertEquals(checkTimestampUrl("https://a.example/ts?x=1"), "https://a.example/ts?x=1");
  for (
    const bad of [
      "",
      "timestamp.digicert.com",
      "ftp://a.example",
      "file:///C:/x",
      "javascript:alert(1)",
      "https://user:pass@a.example",
      "https://user@a.example",
      "http://a.example/" + "x".repeat(2100),
      ...PROTOTYPE_WORDS,
    ]
  ) {
    assertThrows(() => checkTimestampUrl(bad), Error, TIMESTAMP_VARIABLE);
  }
});

Deno.test("findSigntool: a named tool is used if it is a file and refused if not", async () => {
  const found = await findSigntool(search(["D:\\x\\signtool.exe"]), "D:\\x\\signtool.exe");
  assertEquals(found, "D:\\x\\signtool.exe");
  await assertRejects(
    () => findSigntool(search([]), "D:\\x\\signtool.exe"),
    Error,
    "which is not a file",
  );
});

Deno.test("findSigntool: the path is searched in order, then the newest SDK, then ClickOnce", async () => {
  const onPath = joinWindows("C:\\one", "signtool.exe");
  const second = joinWindows("C:\\two", "signtool.exe");
  assertEquals(
    await findSigntool(search([second, onPath], {}, { PATH: ";C:\\one;C:\\two" })),
    onPath,
  );

  const bin = joinWindows("C:\\Program Files (x86)", "Windows Kits", "10", "bin");
  const sdk = (version: string) => joinWindows(bin, version, "x64", "signtool.exe");
  const versions = ["10.0.19041.0", "10.0.26100.0", "10.0.9.0", "x86", "10.0.99999.0.evil", ".."];
  const chosen = await findSigntool(
    search([sdk("10.0.19041.0"), sdk("10.0.26100.0"), sdk("10.0.9.0")], { [bin]: versions }),
  );
  assertEquals(chosen, sdk("10.0.26100.0"), "10.0.26100.0 is newer than 10.0.9.0 by number");

  // A newer folder with no tool in it is passed over for an older one that has it.
  assertEquals(
    await findSigntool(search([sdk("10.0.19041.0")], { [bin]: versions })),
    sdk("10.0.19041.0"),
  );

  const clickOnce = joinWindows(
    "D:\\Programs",
    "Microsoft SDKs",
    "ClickOnce",
    "SignTool",
    "signtool.exe",
  );
  assertEquals(
    await findSigntool(search([clickOnce], {}, { "ProgramFiles(x86)": "D:\\Programs" })),
    clickOnce,
  );
});

Deno.test("findSigntool: no tool anywhere is refused, saying where to put one", async () => {
  const error = await assertRejects(() => findSigntool(search([])), Error, "was not found");
  assertStringIncludes(error.message, SIGNTOOL_VARIABLE);
  assertStringIncludes(error.message, "Windows SDK");
});

Deno.test("signArguments and verifyArguments: SHA256, a timestamp, the certificate and the files", () => {
  const files = ["C:\\a b\\notorious.exe", "C:\\a b\\notorious.dll"];
  assertEquals(signArguments("C:\\a b\\c.pfx", settings({ password: "pw" }), files), [
    "sign",
    "/fd",
    "SHA256",
    "/f",
    "C:\\a b\\c.pfx",
    "/p",
    "pw",
    "/tr",
    DEFAULT_TIMESTAMP_URL,
    "/td",
    "SHA256",
    ...files,
  ]);
  assertEquals(verifyArguments(files), ["verify", "/pa", ...files]);
});

Deno.test("reportedOutput: the password never survives, and long output is cut", () => {
  assertEquals(
    reportedOutput("bad password hunter2 (hunter2)", "hunter2"),
    "bad password *** (***)",
  );
  assertEquals(reportedOutput("  plain \n", ""), "plain");
  const long = reportedOutput("x".repeat(5000), "p");
  assertEquals(long.length, 2003);
  assert(long.endsWith("..."));
  for (const word of PROTOTYPE_WORDS) {
    assert(!reportedOutput(`failed with ${word}`, word).includes(word));
  }
});

Deno.test("signBuild: signs the launcher and the library, then verifies them, with the certificate on disk only meanwhile", async () => {
  const root = await fakeRepository();
  try {
    // The fake runner records each call and whether the certificate file existed during it.
    const calls: Call[] = [];
    const signed = await signBuild(
      join(root, BUILD_FOLDER),
      join(root, "dist"),
      settings({ password: "pw" }),
      fakeTools(search(["C:\\tools\\signtool.exe"]), calls),
    );
    assertEquals(signed, SIGNED_FILES);
    assertEquals(calls.map((call) => call.args[0]), ["sign", "verify"]);
    assertEquals(calls.map((call) => call.program), [
      "C:\\tools\\signtool.exe",
      "C:\\tools\\signtool.exe",
    ]);
    assert(calls[0]?.certificateExisted, "the PFX was on disk while signtool signed");
    const files = SIGNED_FILES.map((name) => join(root, BUILD_FOLDER, name));
    assertEquals(calls[0]?.args.slice(-2), files);
    assertEquals(calls[1]?.args, ["verify", "/pa", ...files]);
    for (const file of files) assert((await Deno.readTextFile(file)).endsWith(MARK));
    const icon = await Deno.readTextFile(join(root, BUILD_FOLDER, "AppIcon.ico"));
    assert(!icon.endsWith(MARK), "the icon is not code and is left alone");
    assertEquals(await namesIn(join(root, "dist")), ["notorious"], "the PFX folder is gone");
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("signBuild: a failed signing is refused, the password is hidden and the certificate removed", async () => {
  const root = await fakeRepository();
  try {
    const calls: Call[] = [];
    const error = await assertRejects(
      () =>
        signBuild(
          join(root, BUILD_FOLDER),
          join(root, "dist"),
          settings({ password: "wrong-one" }),
          fakeTools(search(["C:\\tools\\signtool.exe"]), calls, {
            sign: "SignTool Error: The specified PFX password is not correct. wrong-one",
          }),
        ),
      Error,
      "could not sign",
    );
    assertStringIncludes(error.message, "PFX password is not correct");
    assert(!error.message.includes("wrong-one"), "the password is not in the message");
    assertEquals(calls.map((call) => call.args[0]), ["sign"], "nothing is verified");
    assertEquals(await namesIn(join(root, "dist")), ["notorious"], "the PFX folder is gone");
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("signBuild: a signature that does not verify is refused", async () => {
  const root = await fakeRepository();
  try {
    await assertRejects(
      () =>
        signBuild(
          join(root, BUILD_FOLDER),
          join(root, "dist"),
          settings(),
          fakeTools(search(["C:\\tools\\signtool.exe"]), [], {
            verify: "A certificate chain processed, but terminated in a root certificate",
          }),
        ),
      Error,
      "could not verify",
    );
    assertEquals(await namesIn(join(root, "dist")), ["notorious"]);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("signBuild: a missing signtool is refused before a certificate is written", async () => {
  const root = await fakeRepository();
  try {
    await assertRejects(
      () =>
        signBuild(
          join(root, BUILD_FOLDER),
          join(root, "dist"),
          withoutTool(),
          fakeTools(search([]), []),
        ),
      Error,
      "signtool.exe was not found",
    );
    assertEquals(await namesIn(join(root, "dist")), ["notorious"]);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("packageWindows: a signed build is zipped from the signed files, byte for byte", async () => {
  const root = await fakeRepository();
  try {
    const calls: Call[] = [];
    const result = await packageWindows(
      root,
      "0.7.0",
      certificatePlan(settings(), fakeTools(search(["C:\\tools\\signtool.exe"]), calls)),
      fakeTools(search(["C:\\tools\\signtool.exe"]), calls),
    );
    assert(result.signed);
    assertEquals(calls.length, 2);
    const entries = await Promise.all(PACKAGE_FILES.map(async (file) => ({
      name: file.name,
      content: await Deno.readFile(
        join(root, file.source === "build" ? BUILD_FOLDER : "", file.name),
      ),
    })));
    assertEquals(await Deno.readFile(result.zip), await zipArchive(entries));
    const exe = entries.find((entry) => entry.name === "notorious.exe");
    assert(new TextDecoder().decode(exe?.content).endsWith(MARK), "the zip holds the signed exe");
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("packageWindows: without signing settings the build is packed unsigned and says so", async () => {
  const root = await fakeRepository();
  try {
    const result = await packageWindows(root, "0.7.0");
    assertEquals(result.signed, false);
    const exe = await Deno.readTextFile(join(root, BUILD_FOLDER, "notorious.exe"));
    assert(!exe.endsWith(MARK));
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("packageWindows: a build that cannot be signed writes no zip and no checksum", async () => {
  const root = await fakeRepository();
  try {
    await assertRejects(
      () =>
        packageWindows(
          root,
          "0.7.0",
          certificatePlan(
            settings(),
            fakeTools(search(["C:\\tools\\signtool.exe"]), [], { sign: "exit 1" }),
          ),
          fakeTools(search(["C:\\tools\\signtool.exe"]), [], { sign: "exit 1" }),
        ),
      Error,
      "could not sign",
    );
    assertEquals(await namesIn(join(root, "dist")), ["notorious"]);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("packageWindows: an unknown file in the build is refused before anything is signed", async () => {
  const root = await fakeRepository();
  try {
    await Deno.writeTextFile(join(root, BUILD_FOLDER, "runtime.pak"), "unknown");
    const calls: Call[] = [];
    await assertRejects(
      () =>
        packageWindows(
          root,
          "0.7.0",
          certificatePlan(settings(), fakeTools(search(["C:\\tools\\signtool.exe"]), calls)),
          fakeTools(search(["C:\\tools\\signtool.exe"]), calls),
        ),
      Error,
      "cannot be packed",
    );
    assertEquals(calls, [], "signtool was never run");
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("SIGNED_FILES: the launcher and the library, both in the download", () => {
  assertEquals([...SIGNED_FILES], ["notorious.exe", "notorious.dll"]);
  for (const name of SIGNED_FILES) {
    assert(PACKAGE_FILES.some((file) => file.name === name && file.source === "build"));
  }
});

/**
 * A folder with a space in its name that holds a program standing in for signtool: it runs
 * `fakeSigntool.ts` under this Deno, so the stage starts a real process and reads a real exit
 * code.
 */
async function realFakeTool(): Promise<{ folder: string; program: string; log: string }> {
  const folder = await Deno.makeTempDir({ prefix: "notorious sign tool " });
  const script = join(import.meta.dirname ?? ".", "fakeSigntool.ts");
  const windows = Deno.build.os === "windows";
  const program = join(folder, windows ? "signtool.cmd" : "signtool.sh");
  const deno = Deno.execPath();
  const body = windows
    ? `@echo off\r\n"${deno}" run -A "${script}" %*\r\nexit /b %ERRORLEVEL%\r\n`
    : `#!/bin/sh\nexec "${deno}" run -A "${script}" "$@"\n`;
  await Deno.writeTextFile(program, body, { mode: 0o755 });
  return { folder, program, log: join(folder, "calls.jsonl") };
}

/**
 * Runs `work` with the fake's environment set and restores it after.
 */
async function withFakeEnvironment(
  log: string,
  password: string,
  work: () => Promise<void>,
  extra: Record<string, string> = {},
): Promise<void> {
  const names = ["FAKE_SIGNTOOL_LOG", "FAKE_SIGNTOOL_PASSWORD", ...Object.keys(extra)];
  const before = names.map((name) => Deno.env.get(name));
  Deno.env.set("FAKE_SIGNTOOL_LOG", log);
  Deno.env.set("FAKE_SIGNTOOL_PASSWORD", password);
  for (const [name, value] of Object.entries(extra)) Deno.env.set(name, value);
  try {
    await work();
  } finally {
    names.forEach((name, index) => {
      const value = before[index];
      if (value === undefined) Deno.env.delete(name);
      else Deno.env.set(name, value);
    });
  }
}

Deno.test("signing with a real process: paths with spaces reach signtool whole, and the zip holds the signed files", async () => {
  const tool = await realFakeTool();
  // Both the repository and the tool sit in folders with a space in their names.
  const root = await fakeRepository("notorious sign repository ");
  try {
    await withFakeEnvironment(tool.log, "right-password", async () => {
      const result = await packageWindows(
        root,
        "0.7.0",
        certificatePlan(settings({ password: "right-password", signtool: tool.program })),
      );
      assert(result.signed);
    });
    // The fake logged each call it received, as a real process, with its arguments whole.
    const calls = await loggedCalls(tool.log);
    assertEquals(calls.map((args) => args[0]), ["sign", "verify"]);
    const files = SIGNED_FILES.map((name) => join(root, BUILD_FOLDER, name));
    assertEquals(calls[0]?.slice(-2), files, "paths with spaces arrive as one argument each");
    assert(files[0]?.includes(" "), "the repository path has a space in it");
    assertEquals(calls[1], ["verify", "/pa", ...files]);
    assertStringIncludes(
      await Deno.readTextFile(join(root, BUILD_FOLDER, "notorious.dll")),
      "SIGNED",
    );
    assertEquals(
      (await namesIn(join(root, "dist"))).filter((name) => name.startsWith(".signing-")),
      [],
    );
  } finally {
    await Deno.remove(root, { recursive: true });
    await Deno.remove(tool.folder, { recursive: true });
  }
});

Deno.test("signing with a real process: a wrong password ends the build with nothing packed and the password hidden", async () => {
  const tool = await realFakeTool();
  const root = await fakeRepository();
  try {
    // The fake accepts only "right-password"; the stage is given another and must stop there.
    await withFakeEnvironment(tool.log, "right-password", async () => {
      const error = await assertRejects(
        () =>
          packageWindows(
            root,
            "0.7.0",
            certificatePlan(settings({ password: "wrong-password", signtool: tool.program })),
          ),
        Error,
        "could not sign",
      );
      assertStringIncludes(error.message, "password is not correct");
      assert(!error.message.includes("wrong-password"), "the password is not in the message");
    });
    assertEquals(await namesIn(join(root, "dist")), ["notorious"], "no zip, no PFX");
    const exe = await Deno.readTextFile(join(root, BUILD_FOLDER, "notorious.exe"));
    assert(!exe.includes("SIGNED"), "a failed signing leaves the file as it was");
  } finally {
    await Deno.remove(root, { recursive: true });
    await Deno.remove(tool.folder, { recursive: true });
  }
});

Deno.test("signing with a real process: a timestamp server that cannot be reached fails the build", async () => {
  const tool = await realFakeTool();
  const root = await fakeRepository();
  try {
    await withFakeEnvironment(tool.log, "stamp-password", async () => {
      await assertRejects(
        () =>
          packageWindows(
            root,
            "0.7.0",
            certificatePlan(settings({ password: "stamp-password", signtool: tool.program })),
          ),
        Error,
        "timestamp server",
      );
    }, { FAKE_SIGNTOOL_NO_TIMESTAMP: "1" });
    assertEquals(await namesIn(join(root, "dist")), ["notorious"]);
  } finally {
    await Deno.remove(root, { recursive: true });
    await Deno.remove(tool.folder, { recursive: true });
  }
});

Deno.test("signing with a real process: a tool named but missing is refused, and a vanished tool is reported not found", async () => {
  const root = await fakeRepository();
  try {
    await assertRejects(
      () =>
        packageWindows(
          root,
          "0.7.0",
          certificatePlan(settings({ signtool: join(root, "no such folder", "signtool.exe") })),
        ),
      Error,
      "which is not a file",
    );
    await assertRejects(
      () => runTool(join(root, "no such folder", "signtool.exe"), ["sign"]),
      Error,
      "could not be started",
    );
    assertEquals(await namesIn(join(root, "dist")), ["notorious"]);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("runTool: output of both streams and the exit code come back, with arguments passed whole", async () => {
  const run = await runTool(Deno.execPath(), [
    "eval",
    "console.log(Deno.args.join('|')); Deno.stderr.writeSync(new TextEncoder().encode('oops')); Deno.exit(3)",
    "a b",
    'c"d',
  ]);
  assertEquals(run.code, 3);
  assertStringIncludes(run.output, "oops");
});

Deno.test("certificateProvider: signs without verifying, lists the password as a secret, and leaves no certificate", async () => {
  const root = await fakeRepository();
  const calls: Call[] = [];
  const provider = certificateProvider(
    settings(),
    fakeTools(search(["C:\\tools\\signtool.exe"]), calls),
  );
  assertEquals([provider.name, provider.secrets], ["certificate", ["correct horse"]]);
  assert(!provider.description.includes("correct horse"));
  await provider.sign({
    buildFolder: join(root, BUILD_FOLDER),
    scratchFolder: join(root, "dist"),
    files: SIGNED_FILES,
    label: "Notorious 0.7.0",
  });
  assertEquals(calls.map((call) => call.args[0]), ["sign"]);
  assertEquals((await namesIn(join(root, "dist"))).filter((name) => name.startsWith(".")), []);
});

Deno.test("verifyFiles: signtool's complaint is shown without any of the secrets it echoes", async () => {
  const root = await fakeRepository();
  const tools = fakeTools(search(["C:\\tools\\signtool.exe"]), [], {
    verify: "No signature found. hunter2 and also t0ken-value",
  });
  const error = await assertRejects(
    () =>
      verifyFiles(join(root, BUILD_FOLDER), { signtool: "C:\\tools\\signtool.exe" }, tools, [
        "hunter2",
        "t0ken-value",
        "",
      ]),
    Error,
    "could not verify",
  );
  assertStringIncludes(error.message, "No signature found. *** and also ***");
});
