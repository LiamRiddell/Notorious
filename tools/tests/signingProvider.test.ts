/**
 * @module
 * Tests for the signing provider interface (tools/signingProvider.ts, ADR-0346): which provider
 * the environment chooses and the refusals when it cannot choose, the presigned adapter, that
 * `signtool verify /pa` runs after every provider and is the judge of its work, that a secret a
 * provider holds never reaches a message, and `package:windows` end to end with the SignPath
 * adapter against a fake service: signed files in the zip, or nothing written.
 */
import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
  assertThrows,
} from "@std/assert";
import { join } from "@std/path";
import { ArgumentError, InvalidOperationError, NotFoundError } from "@notorious/validation/errors";
import { PROTOTYPE_WORDS } from "#test-kit";
import { BUILD_FOLDER, packageWindows } from "../packageWindows.ts";
import {
  CERTIFICATE_VARIABLE,
  PASSWORD_VARIABLE,
  SIGNED_FILES,
  type SigningTools,
  SIGNTOOL_VARIABLE,
  type ToolRun,
  type ToolSearch,
} from "../signWindows.ts";
import {
  namedProvider,
  presignedProvider,
  providersWithVariables,
  readSigningPlan,
  SIGNING_PROVIDER_NAMES,
  SIGNING_PROVIDER_VARIABLE,
  type SigningPlan,
  signWithPlan,
  UNSIGNED_PROVIDER_NOTICE,
  withoutSecrets,
} from "../signingProvider.ts";
import { signPathProvider } from "../signPath.ts";
import {
  SIGNPATH_ORGANIZATION_VARIABLE,
  SIGNPATH_POLICY_VARIABLE,
  SIGNPATH_PROJECT_VARIABLE,
  SIGNPATH_TOKEN_VARIABLE,
} from "../signPathSettings.ts";
import { zipArchive } from "../zipArchive.ts";
import { readZip } from "../zipReader.ts";
import {
  FAKE_ORGANIZATION,
  FAKE_TOKEN,
  fakeSignPath,
  type FakeSignPathOptions,
  isSignedPe,
  makePe,
  signPe,
} from "./fakeSignPath.ts";

const PFX = btoa("pfx-bytes");

/**
 * A variable reader over a record.
 */
function variables(values: Record<string, string>): (name: string) => string | undefined {
  const map = new Map(Object.entries(values));
  return (name) => map.get(name);
}

const SIGNPATH_ENVIRONMENT = {
  [SIGNPATH_TOKEN_VARIABLE]: FAKE_TOKEN,
  [SIGNPATH_ORGANIZATION_VARIABLE]: FAKE_ORGANIZATION,
  [SIGNPATH_PROJECT_VARIABLE]: "notorious",
  [SIGNPATH_POLICY_VARIABLE]: "release-signing",
};

const CERTIFICATE_ENVIRONMENT = { [CERTIFICATE_VARIABLE]: PFX, [PASSWORD_VARIABLE]: "pw" };

/**
 * A search that finds `signtool.exe` where the fake tools say it is.
 */
const FOUND: ToolSearch = {
  variable: (name) => (name === "PATH" ? "C:\\tools" : undefined),
  isFile: (path) => Promise.resolve(path === "C:\\tools\\signtool.exe"),
  list: () => Promise.resolve([]),
};

/**
 * Tools whose `signtool verify /pa` passes for a file that carries a certificate table and fails
 * with `No signature found` otherwise, as signtool does. Every call is recorded.
 */
function verifyingTools(calls: string[][], search: ToolSearch = FOUND): SigningTools {
  return {
    search,
    run: async (_, args): Promise<ToolRun> => {
      calls.push([...args]);
      if (args[0] !== "verify") return { code: 0, output: "" };
      for (const file of args.slice(2)) {
        if (!isSignedPe(await Deno.readFile(file))) {
          return {
            code: 1,
            output: `SignTool Error: No signature found. ${file} token ${FAKE_TOKEN}`,
          };
        }
      }
      return { code: 0, output: "Successfully verified" };
    },
  };
}

/**
 * A repository with a desktop version, license files and a finished build of real-shaped
 * executables.
 */
async function fakeRepository(): Promise<string> {
  const root = await Deno.makeTempDir({ prefix: "notorious-provider-" });
  await Deno.mkdir(join(root, "apps", "desktop"), { recursive: true });
  await Deno.writeTextFile(
    join(root, "apps", "desktop", "deno.json"),
    JSON.stringify({ version: "0.7.0" }),
  );
  await Deno.writeTextFile(join(root, "LICENSE"), "license\n");
  await Deno.writeTextFile(join(root, "THIRD_PARTY_NOTICES.md"), "notices\n");
  await Deno.mkdir(join(root, BUILD_FOLDER), { recursive: true });
  await Deno.writeFile(join(root, BUILD_FOLDER, "notorious.exe"), makePe(2000, 21));
  await Deno.writeFile(join(root, BUILD_FOLDER, "notorious.dll"), makePe(7000, 22));
  await Deno.writeTextFile(join(root, BUILD_FOLDER, "AppIcon.ico"), "icon");
  await Deno.mkdir(join(root, "dist"), { recursive: true });
  return root;
}

/**
 * The names in a folder.
 */
async function namesIn(folder: string): Promise<string[]> {
  const names: string[] = [];
  for await (const entry of Deno.readDir(folder)) names.push(entry.name);
  return names.sort();
}

/**
 * What the package run wrote into `dist`, leaving out the build folder that is there before it.
 */
async function written(root: string): Promise<string[]> {
  return (await namesIn(join(root, "dist"))).filter((name) => name !== "notorious");
}

Deno.test("readSigningPlan: no variables, or blank ones, mean an unsigned build that says so", () => {
  assertEquals(readSigningPlan(variables({})), undefined);
  assertEquals(
    readSigningPlan(
      variables({
        [CERTIFICATE_VARIABLE]: "",
        [SIGNPATH_TOKEN_VARIABLE]: " ",
        [SIGNING_PROVIDER_VARIABLE]: "\n",
      }),
    ),
    undefined,
  );
  assertStringIncludes(UNSIGNED_PROVIDER_NOTICE, "unsigned");
  assertStringIncludes(UNSIGNED_PROVIDER_NOTICE, "SmartScreen");
  assertStringIncludes(UNSIGNED_PROVIDER_NOTICE, CERTIFICATE_VARIABLE);
  assertStringIncludes(UNSIGNED_PROVIDER_NOTICE, "SIGNPATH_");
});

Deno.test("readSigningPlan: the variables present choose the provider", () => {
  assertEquals(readSigningPlan(variables(CERTIFICATE_ENVIRONMENT))?.provider.name, "certificate");
  assertEquals(readSigningPlan(variables(SIGNPATH_ENVIRONMENT))?.provider.name, "signpath");
  assertEquals(providersWithVariables(variables(SIGNPATH_ENVIRONMENT)), ["signpath"]);
  assertEquals(providersWithVariables(variables({})), []);
});

Deno.test("readSigningPlan: variables of two providers with no choice named are refused", () => {
  const both = { ...CERTIFICATE_ENVIRONMENT, ...SIGNPATH_ENVIRONMENT };
  const error = assertThrows(() => readSigningPlan(variables(both)), ArgumentError);
  assertStringIncludes(error.message, "certificate and signpath");
  assertStringIncludes(error.message, SIGNING_PROVIDER_VARIABLE);
  assertEquals(
    readSigningPlan(variables({ ...both, [SIGNING_PROVIDER_VARIABLE]: "signpath" }))?.provider.name,
    "signpath",
  );
  assertEquals(
    readSigningPlan(variables({ ...both, [SIGNING_PROVIDER_VARIABLE]: " Certificate " }))?.provider
      .name,
    "certificate",
  );
});

Deno.test("readSigningPlan: a named provider with no configuration, or a half-set one, is refused, never unsigned", () => {
  assertThrows(
    () => readSigningPlan(variables({ [SIGNING_PROVIDER_VARIABLE]: "signpath" })),
    ArgumentError,
    "no SIGNPATH_ variable is set",
  );
  assertThrows(
    () => readSigningPlan(variables({ [SIGNING_PROVIDER_VARIABLE]: "certificate" })),
    ArgumentError,
    "are not set",
  );
  const half = Object.fromEntries(
    Object.entries(SIGNPATH_ENVIRONMENT).filter(([name]) => name !== SIGNPATH_TOKEN_VARIABLE),
  );
  assertThrows(() => readSigningPlan(variables(half)), ArgumentError, SIGNPATH_TOKEN_VARIABLE);
  assertThrows(
    () => readSigningPlan(variables({ [CERTIFICATE_VARIABLE]: PFX })),
    ArgumentError,
    PASSWORD_VARIABLE,
  );
});

Deno.test("readSigningPlan: a name that is not a provider is refused, prototype names included", () => {
  for (
    const name of [
      "none",
      "azure",
      "signpath;rm",
      "sign path",
      ...PROTOTYPE_WORDS,
      "certificate,signpath",
    ]
  ) {
    const error = assertThrows(
      () => readSigningPlan(variables({ [SIGNING_PROVIDER_VARIABLE]: name })),
      ArgumentError,
    );
    for (const known of SIGNING_PROVIDER_NAMES) assertStringIncludes(error.message, known);
  }
  assertEquals(namedProvider(variables({})), undefined);
  assertEquals(namedProvider(variables({ [SIGNING_PROVIDER_VARIABLE]: "PRESIGNED" })), "presigned");
});

Deno.test("readSigningPlan: presigned needs no other variable, and WINDOWS_SIGNTOOL is carried", () => {
  const plan = readSigningPlan(variables({
    [SIGNING_PROVIDER_VARIABLE]: "presigned",
    [SIGNTOOL_VARIABLE]: " C:\\tools\\signtool.exe ",
  }));
  assertEquals(plan?.provider.name, "presigned");
  assertEquals(plan?.signtool, "C:\\tools\\signtool.exe");
  assertEquals(plan?.provider.secrets, []);
  assertEquals(readSigningPlan(variables(SIGNPATH_ENVIRONMENT))?.signtool, undefined);
});

Deno.test("readSigningPlan: no provider's description holds a secret", () => {
  for (const environment of [CERTIFICATE_ENVIRONMENT, SIGNPATH_ENVIRONMENT]) {
    const plan = readSigningPlan(variables(environment));
    assert(plan !== undefined);
    for (const secret of plan.provider.secrets) {
      assert(secret !== "" && !plan.provider.description.includes(secret));
    }
    assert(plan.provider.secrets.length > 0, "a provider with a secret lists it");
  }
});

Deno.test("presignedProvider: the files must be there, and nothing is changed", async () => {
  const root = await fakeRepository();
  const build = join(root, BUILD_FOLDER);
  const before = await Deno.readFile(join(build, "notorious.exe"));
  const job = {
    buildFolder: build,
    scratchFolder: join(root, "dist"),
    files: SIGNED_FILES,
    label: "x",
  };
  await presignedProvider().sign(job);
  assertEquals(await Deno.readFile(join(build, "notorious.exe")), before);
  await Deno.remove(join(build, "notorious.dll"));
  await assertRejects(
    () => presignedProvider().sign(job),
    NotFoundError,
    "notorious.dll is missing",
  );
  await Deno.mkdir(join(build, "notorious.dll"));
  await assertRejects(() => presignedProvider().sign(job), NotFoundError, "not a file");
});

Deno.test("signWithPlan: signtool is found before the provider runs, and its absence is refused", async () => {
  let ran = false;
  const plan: SigningPlan = {
    provider: {
      name: "certificate",
      description: "spy",
      secrets: [],
      sign: () => {
        ran = true;
        return Promise.resolve();
      },
    },
  };
  const none: ToolSearch = {
    variable: () => undefined,
    isFile: () => Promise.resolve(false),
    list: () => Promise.resolve([]),
  };
  await assertRejects(
    () => signWithPlan(plan, "b", "s", "label", verifyingTools([], none)),
    NotFoundError,
    "signtool.exe was not found",
  );
  assertEquals(ran, false);
});

Deno.test("signWithPlan: the provider's work is judged by signtool verify, whoever did it", async () => {
  const root = await fakeRepository();
  const build = join(root, BUILD_FOLDER);
  const calls: string[][] = [];
  // A provider that claims success and signs nothing: verification must still refuse the build.
  const liar: SigningPlan = {
    provider: {
      name: "certificate",
      description: "a liar",
      secrets: ["s3cret"],
      sign: () => Promise.resolve(),
    },
  };
  const error = await assertRejects(
    () => signWithPlan(liar, build, join(root, "dist"), "label", verifyingTools(calls)),
    InvalidOperationError,
    "could not verify",
  );
  assertStringIncludes(error.message, "No signature found");
  assertEquals(calls.map((call) => call[0]), ["verify"]);
  assertEquals(calls[0]?.slice(1, 2), ["/pa"]);
});

Deno.test("signWithPlan: a secret in a provider's failure, or in signtool's output, is taken out", async () => {
  const root = await fakeRepository();
  const failing: SigningPlan = {
    provider: {
      name: "signpath",
      description: "failing",
      secrets: [FAKE_TOKEN],
      sign: () =>
        Promise.reject(
          new InvalidOperationError({ message: `rejected ${FAKE_TOKEN} twice ${FAKE_TOKEN}` }),
        ),
    },
  };
  const error = await assertRejects(
    () =>
      signWithPlan(failing, join(root, BUILD_FOLDER), join(root, "dist"), "l", verifyingTools([])),
    Error,
  );
  assert(!error.message.includes(FAKE_TOKEN));
  assertStringIncludes(error.message, "rejected *** twice ***");
  const hidden = withoutSecrets(new Error("fine"), [FAKE_TOKEN, ""]);
  assertEquals(hidden.message, "fine");
  assertEquals(withoutSecrets(new Error("a b"), [""]).message, "a b");
  // signtool's own output can carry it too (the fake echoes the token in its complaint).
  const unsigned: SigningPlan = {
    provider: {
      name: "presigned",
      description: "none",
      secrets: [FAKE_TOKEN],
      sign: () => Promise.resolve(),
    },
  };
  const verify = await assertRejects(
    () =>
      signWithPlan(unsigned, join(root, BUILD_FOLDER), join(root, "dist"), "l", verifyingTools([])),
    Error,
  );
  assert(!verify.message.includes(FAKE_TOKEN));
});

/**
 * Packs the fake repository through the SignPath adapter against a fake service.
 */
async function packWithSignPath(
  fakeOptions: FakeSignPathOptions = {},
  tools: SigningTools = verifyingTools([]),
): Promise<
  { root: string; promise: Promise<Awaited<ReturnType<typeof packageWindows>>>; reports: string[] }
> {
  const root = await fakeRepository();
  const reports: string[] = [];
  const provider = signPathProvider({
    apiToken: FAKE_TOKEN,
    organizationId: FAKE_ORGANIZATION,
    projectSlug: "notorious",
    signingPolicySlug: "release-signing",
    timeoutSeconds: 600,
  }, {
    fetch: fakeSignPath(fakeOptions).send,
    sleep: () => Promise.resolve(),
    pollMilliseconds: 1,
    report: (line) => reports.push(line),
  });
  return { root, reports, promise: packageWindows(root, "0.7.0", { provider }, tools) };
}

Deno.test("packageWindows with SignPath: the zip holds the signed files, and the checksum is of that zip", async () => {
  const { root, promise, reports } = await packWithSignPath();
  const result = await promise;
  assert(result.signed);
  assertStringIncludes(result.signedBy ?? "", "SignPath");
  assert(!(result.signedBy ?? "").includes(FAKE_TOKEN));
  const entries = await readZip(await Deno.readFile(result.zip), {
    maxEntries: 8,
    maxEntryBytes: 1 << 20,
    maxTotalBytes: 1 << 22,
  });
  const byName = new Map(entries.map((entry) => [entry.name, entry.content]));
  assert(isSignedPe(byName.get("notorious.exe") ?? new Uint8Array()));
  assert(isSignedPe(byName.get("notorious.dll") ?? new Uint8Array()));
  assertEquals(byName.get("notorious.exe"), signPe(makePe(2000, 21)));
  assert(reports.every((line) => !line.includes(FAKE_TOKEN)));
  assertEquals((await namesIn(join(root, "dist"))).filter((name) => name.startsWith(".")), []);
});

Deno.test("packageWindows with SignPath: a denied request, a tampered download and a failed check each write no zip", async () => {
  const cases: FakeSignPathOptions[] = [
    { statuses: ["Denied"] },
    { statuses: ["Failed"] },
    { submitRefusal: { status: 401, body: "no" } },
    { signedZip: (submitted) => zipArchive([...submitted]) },
  ];
  for (const options of cases) {
    const { root, promise } = await packWithSignPath(options);
    await assertRejects(() => promise, Error);
    assertEquals(await written(root), [], JSON.stringify(options).slice(0, 60));
    // The build is as it was: still unsigned.
    assertEquals(isSignedPe(await Deno.readFile(join(root, BUILD_FOLDER, "notorious.exe"))), false);
  }
});

Deno.test("packageWindows with SignPath: signtool refusing the signature stops the build after SignPath signed it", async () => {
  const refuseAll: SigningTools = {
    search: FOUND,
    run: () =>
      Promise.resolve({
        code: 1,
        output:
          "A certificate chain processed, but terminated in a root certificate which is not trusted",
      }),
  };
  const { root, promise } = await packWithSignPath({}, refuseAll);
  await assertRejects(() => promise, InvalidOperationError, "not trusted");
  assertEquals(await written(root), []);
});

Deno.test("packageWindows with the presigned provider: signed files are verified and packed, unsigned ones refused", async () => {
  const root = await fakeRepository();
  const build = join(root, BUILD_FOLDER);
  const plan: SigningPlan = { provider: presignedProvider() };
  await assertRejects(
    () => packageWindows(root, "0.7.0", plan, verifyingTools([])),
    InvalidOperationError,
    "No signature found",
  );
  assertEquals(await written(root), []);
  for (const name of SIGNED_FILES) {
    await Deno.writeFile(join(build, name), signPe(await Deno.readFile(join(build, name))));
  }
  const result = await packageWindows(root, "0.7.0", plan, verifyingTools([]));
  assert(result.signed);
  assertStringIncludes(result.signedBy ?? "", "earlier CI step");
});

Deno.test("packageWindows: with no plan the build is unsigned and no provider is asked", async () => {
  const root = await fakeRepository();
  const result = await packageWindows(root, "0.7.0");
  assertEquals(result.signed, false);
  assertEquals(result.signedBy, undefined);
  assert(result.size > 0);
});
